// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { doc, getDocFromServer } from 'firebase/firestore'
import { db } from '@/shared/firebase/config'
import { AI_SESSION_CREATED_KEY, AI_SESSION_ID_KEY } from '../constants'
import { isSessionHeld } from './ai-session-lock'
import { endServerSession, isAiTeardownPending } from './ai-session-teardown'

// Which stored session this browser may carry on with: only the one it created.
//
// The session id alone does not say that. When this browser creates a session it
// records the document's `createdAt`, which is the server's clock and which no
// browser update can change, together with the id. A stored id is resumed only
// if the document there still has exactly that `createdAt`.
//
// Being resumable and being known to the teardown are two different things: this
// record decides the first; AI_SESSION_ID_KEY and the pending-teardown marker
// serve the second. Refusing a session removes the record first, so the id can
// wait in either of those places to be ended without ever being resumed.
//
// A session another tab is still creating has no record yet, and has none at all
// when the read after the create failed. While that tab holds it (its lock,
// ai-session-lock.ts), it is neither resumed nor ended here.

const SESSIONS_COL = 'anonymous_sessions'

/** A Firestore timestamp's two parts, compared exactly. */
export interface CreatedAt {
  seconds: number
  nanoseconds: number
}

function asCreatedAt(value: unknown): CreatedAt | null {
  const v = value as Partial<CreatedAt> | null | undefined
  return typeof v?.seconds === 'number' && typeof v.nanoseconds === 'number'
    ? { seconds: v.seconds, nanoseconds: v.nanoseconds }
    : null
}

/** True when a session document's `createdAt` is exactly the recorded one. */
export function hasCreatedAt(data: Record<string, unknown>, recorded: CreatedAt): boolean {
  const actual = asCreatedAt(data.createdAt)
  return actual?.seconds === recorded.seconds && actual.nanoseconds === recorded.nanoseconds
}

/** The value recorded for this id, or null: none, unreadable, or for another id. */
export function readSessionRecord(sessionId: string): CreatedAt | null {
  try {
    const stored = JSON.parse(localStorage.getItem(AI_SESSION_CREATED_KEY) ?? 'null') as
      | { id?: unknown }
      | null
    return stored?.id === sessionId ? asCreatedAt(stored) : null
  } catch {
    return null
  }
}

/** Forget the recorded value, but only this id's: another tab may have started a newer session. */
function forgetSessionRecord(sessionId: string): void {
  if (readSessionRecord(sessionId)) localStorage.removeItem(AI_SESSION_CREATED_KEY)
}

/**
 * Record the session this browser has just created. Call it ONLY directly after
 * the create is acknowledged: a value filled in from any later read would say
 * nothing about who created the document.
 *
 * @returns The recorded value, or null when the read failed. The session then
 *   works now and is not resumable later.
 */
export async function recordCreatedSession(sessionId: string): Promise<CreatedAt | null> {
  try {
    const snap = await getDocFromServer(doc(db!, SESSIONS_COL, sessionId))
    const createdAt = snap.exists() ? asCreatedAt(snap.data().createdAt) : null
    // A sign-out or Disconnect during the read has already forgotten the id.
    if (!createdAt || localStorage.getItem(AI_SESSION_ID_KEY) !== sessionId) return null
    localStorage.setItem(AI_SESSION_CREATED_KEY, JSON.stringify({ id: sessionId, ...createdAt }))
    return createdAt
  } catch (err) {
    console.error('[AI] Session record failed:', err)
    return null
  }
}

/**
 * What the relay wrote at the latest pairing, or null when no assistant has used a
 * code yet. Every pairing writes a new value, so a change means a code was used.
 * Compared, never shown, logged or stored.
 */
export function pairingOf(data: Record<string, unknown>): string | null {
  return typeof data.tokenHash === 'string' ? data.tokenHash : null
}

export type StoredSession =
  | { status: 'gone' }
  | { status: 'refused' }
  /** No record here, and a tab is creating it or holds it: leave it alone. */
  | { status: 'held' }
  | { status: 'own'; createdAt: CreatedAt; data: Record<string, unknown> }

/**
 * Look at the document a stored id names, before anything is done with it. The
 * record is read after the document, so a sign-out meanwhile counts.
 *
 * The lock is asked about first. The tab that creates a session has the lock before
 * it stores the id, so "not held" means it has let go, and a record it wrote is
 * there to be read. The lock counts only when there is no record: a session whose
 * record does not match is refused whoever holds it.
 *
 * @throws When the server cannot be read. That is never a match.
 */
export async function checkStoredSession(sessionId: string): Promise<StoredSession> {
  const held = await isSessionHeld(sessionId)
  const snap = await getDocFromServer(doc(db!, SESSIONS_COL, sessionId))
  const createdAt = readSessionRecord(sessionId)
  if (held && !createdAt) return { status: 'held' }
  if (!snap.exists()) return { status: 'gone' }
  const data = snap.data()
  if (!createdAt || !hasCreatedAt(data, createdAt)) return { status: 'refused' }
  const expiresAt = (data.expiresAt as { toDate?: () => Date } | null | undefined)?.toDate?.()
  if (expiresAt && expiresAt < new Date()) return { status: 'gone' }
  return { status: 'own', createdAt, data }
}

/**
 * End a session this browser will not carry on with. The id is dropped only once
 * the teardown has ended it or parked it for a retry; until then it stays where
 * the sign-in and sign-out teardowns look.
 */
export async function endRefusedSession(sessionId: string): Promise<void> {
  forgetSessionRecord(sessionId)
  const ended = await endServerSession(sessionId)
  if (!ended && !isAiTeardownPending(sessionId)) return
  if (localStorage.getItem(AI_SESSION_ID_KEY) === sessionId) localStorage.removeItem(AI_SESSION_ID_KEY)
}

/** A stored session a start may carry on with. */
export interface ClaimedSession {
  createdAt: CreatedAt
  pairing: string | null
}

/**
 * The recorded `createdAt` when a start may carry on with this stored session,
 * with its latest pairing, or null when it needs a new one. A refused session is ended first, awaited:
 * the new id replaces this one in storage. 'held' when another tab has it: no new one may replace it
 * there, or nobody would end it once that tab closes.
 *
 * @throws When the server cannot be read.
 */
export async function claimStoredSession(sessionId: string): Promise<ClaimedSession | 'held' | null> {
  const stored = await checkStoredSession(sessionId)
  if (stored.status === 'held') return 'held'
  if (stored.status === 'refused') await endRefusedSession(sessionId)
  return stored.status === 'own' ? { createdAt: stored.createdAt, pairing: pairingOf(stored.data) } : null
}
