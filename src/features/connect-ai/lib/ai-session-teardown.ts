// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { doc, deleteDoc } from 'firebase/firestore'
import type { Firestore } from 'firebase/firestore'
import { httpsCallable } from 'firebase/functions'
import { db, functionsInstance } from '@/shared/firebase/config'
import { AI_ENDING_KEY, AI_TEARDOWN_PENDING_KEY } from '../constants'

// The bounded, failure-aware core of the Connect AI teardown. useAiConnectivity's
// teardown runs the in-memory cleanup and then delegates the server side here, so
// the same server call + retry-marker logic is reused by the on-load / on-online
// retry that AiTeardownBanner drives. Mirrors SPERT Story Map's aiSessionTeardown.

const SESSIONS_COL = 'anonymous_sessions'

/** Bound the whole server teardown so a flaky network cannot hang sign-out. */
const TEARDOWN_TIMEOUT_MS = 10_000

/**
 * Same-tab signal that the pending marker changed. AiTeardownBanner is mounted
 * once, app-wide, so it cannot learn of a set/clear from a `storage` event
 * (those fire only in OTHER tabs). This custom event lets it re-read.
 */
export const AI_TEARDOWN_CHANGED_EVENT = 'spert:forecaster-ai-teardown-changed'

function notifyTeardownChanged(): void {
  try {
    window.dispatchEvent(new CustomEvent(AI_TEARDOWN_CHANGED_EVENT))
  } catch {
    // no window (non-DOM env)
  }
}

/** The session ids stored under one of the two keys, oldest first. */
function readIds(key: string): string[] {
  try {
    return (localStorage.getItem(key) ?? '').split(',').filter(Boolean)
  } catch {
    return []
  }
}

/** Store one id beside those already there. False when the browser refused the write. */
function addId(key: string, sessionId: string): boolean {
  const ids = readIds(key)
  if (ids.includes(sessionId)) return true
  try {
    localStorage.setItem(key, [...ids, sessionId].join(','))
    return true
  } catch {
    return false
  }
}

/** Remove one id, leaving the others. False when it was not there. */
function removeId(key: string, sessionId: string): boolean {
  const ids = readIds(key)
  if (!ids.includes(sessionId)) return false
  const rest = ids.filter((id) => id !== sessionId)
  try {
    if (rest.length === 0) localStorage.removeItem(key)
    else localStorage.setItem(key, rest.join(','))
  } catch {
    // no localStorage
  }
  return true
}

/** The oldest session id parked for a later teardown retry, or null. */
export function getPendingAiTeardownSessionId(): string | null {
  return readIds(AI_TEARDOWN_PENDING_KEY)[0] ?? null
}

/** Whether this session is parked for a later teardown retry. */
export function isAiTeardownPending(sessionId: string): boolean {
  return readIds(AI_TEARDOWN_PENDING_KEY).includes(sessionId)
}

/** Whether a later load will find this session among those still to be ended. */
export function isAiEndingNoted(sessionId: string): boolean {
  return readIds(AI_ENDING_KEY).includes(sessionId) || isAiTeardownPending(sessionId)
}

/**
 * Record what one request to end a session came to. Several may run for one id
 * (another tab, a retry), and one success settles it: a request that fails later
 * finds the id no longer noted and parks nothing. An id that cannot be parked
 * stays noted, so the next load still finds it.
 */
function settleEnding(sessionId: string, ended: boolean): void {
  if (ended) {
    removeId(AI_ENDING_KEY, sessionId)
    if (removeId(AI_TEARDOWN_PENDING_KEY, sessionId)) notifyTeardownChanged()
    return
  }
  if (!readIds(AI_ENDING_KEY).includes(sessionId)) return
  if (addId(AI_TEARDOWN_PENDING_KEY, sessionId)) removeId(AI_ENDING_KEY, sessionId)
  notifyTeardownChanged()
}

/** Forget every parked session (the banner's Dismiss). */
export function clearPendingAiTeardown(): void {
  let had = false
  try {
    had = localStorage.getItem(AI_TEARDOWN_PENDING_KEY) !== null
    localStorage.removeItem(AI_TEARDOWN_PENDING_KEY)
  } catch {
    // no localStorage
  }
  if (had) notifyTeardownChanged()
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const id = setTimeout(() => reject(new Error('teardown-timeout')), ms)
    p.then(
      (v) => {
        clearTimeout(id)
        resolve(v)
      },
      (e) => {
        clearTimeout(id)
        reject(e)
      },
    )
  })
}

/** Delete the Read-mode snapshot. Never throws: the server's teardown removes it as well. */
async function deleteSnapshot(database: Firestore, sessionId: string): Promise<void> {
  try {
    await deleteDoc(doc(database, SESSIONS_COL, sessionId, 'snapshot', 'current'))
  } catch {
    // non-fatal
  }
}

/**
 * The bounded server-side teardown.
 *
 * Read Mode off (`deleteSession` false) deletes only the snapshot, and waits for it.
 *
 * Ending the session calls the `teardownAiSession` Cloud Function, which deletes
 * the session document, then the ops and the snapshot. The snapshot delete is asked
 * for first, so that the copy can go even where the call fails (the rules put no
 * condition on it), but the call never waits for it: at a sign-out the Firestore
 * instance is replaced in the same turn, and a write still on its way then never
 * settles.
 *
 * Both are bounded by one timeout — a request may not settle while the backend is
 * unreachable, and navigator.onLine can be true when it still is (captive portal,
 * dropped VPN, proxy).
 *
 * @param sessionId The anonymous session id.
 * @param deleteSession True to end the session (sign-out, Disconnect); false for
 *   Read-mode off, which deletes only the snapshot and keeps the pairing.
 * @returns True on a confirmed server teardown.
 */
export async function runServerTeardown(sessionId: string, deleteSession: boolean): Promise<boolean> {
  const database = db
  const fns = functionsInstance
  if (!database) return false
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false
  const run = async () => {
    const snapshotDeleted = deleteSnapshot(database, sessionId)
    if (!deleteSession) return snapshotDeleted
    if (!fns) throw new Error('functions-unavailable')
    await httpsCallable(fns, 'teardownAiSession')({ sessionId })
  }
  try {
    await withTimeout(run(), TEARDOWN_TIMEOUT_MS)
    return true
  } catch (err) {
    if (deleteSession) {
      console.error(
        '[AI] Could not reach the server to end the AI session; it may ' +
          'stay live until it TTL-expires in 7 days unless retried:',
        err,
      )
    }
    return false
  }
}

/**
 * End a session on the server (sign-out, Disconnect, or a stored session this
 * browser will not resume). The id is noted before anything is asked, in the same
 * turn as this call, so a page closed before the answer leaves it for the next
 * load. A failure parks it, so AiTeardownBanner can warn the user and the teardown
 * can be retried.
 *
 * @param sessionId The session to end.
 * @returns True when the server session was confirmed ended.
 */
export async function endServerSession(sessionId: string): Promise<boolean> {
  addId(AI_ENDING_KEY, sessionId)
  const ended = await runServerTeardown(sessionId, true)
  settleEnding(sessionId, ended)
  return ended
}

/**
 * Retry every teardown that failed or was never answered (next load, when the
 * browser is back online, and at a sign-in or sign-out). What cannot be ended now is
 * parked, so the user is told.
 *
 * @param except A session the caller is ending itself.
 * @returns True when nothing it tried is left.
 */
export async function retryPendingAiTeardown(except: string | null = null): Promise<boolean> {
  const ids = new Set([...readIds(AI_TEARDOWN_PENDING_KEY), ...readIds(AI_ENDING_KEY)])
  if (except) ids.delete(except)
  const results = await Promise.all([...ids].map(async (id) => {
    const ended = await runServerTeardown(id, true)
    settleEnding(id, ended)
    return ended
  }))
  return results.every(Boolean)
}
