// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { LOCK_FALLBACK_PREFIX } from './keys'
import { SESSION_ENDED, currentSessionEnd, untilSessionEnds } from './sessionEnd'

/**
 * The per-account lock (ACCOUNT-CONTRACT §7.1 K3; Story Map's `lock.ts`): the per-account phase and each project's move
 * run under it, so two tabs never recognise, resolve or move the same account's projects at once. Web Locks where the
 * browser has them (exclusive across the origin's tabs); otherwise a timestamp key, `spert_acct:lockfallback:{uid}`:
 * wait while another holder's key is under 30 s old, then take it.
 */

export const accountLockName = (uid: string): string => `spert-forecaster:account:${uid}`
export const lockFallbackKey = (uid: string): string => `${LOCK_FALLBACK_PREFIX}${uid}`

/** The fallback key is a lock no one holds once it is this old (a tab closed while holding it). */
export const FALLBACK_LOCK_TIMEOUT_MS = 30_000
/** How often a waiter looks at the fallback key again. */
export const FALLBACK_POLL_MS = 200

interface LocksLike { request: (name: string, cb: () => unknown) => Promise<unknown> }

function webLocks(): LocksLike | null {
  const locks = typeof navigator !== 'undefined' ? (navigator as Navigator & { locks?: LocksLike }).locks : undefined
  return locks && typeof locks.request === 'function' ? locks : null
}

/** The fallback key's timestamp, or null when absent or unreadable (both count as free). */
function readFallback(key: string): number | null {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? 'null') as { ts?: unknown } | null
    return typeof v?.ts === 'number' ? v.ts : null
  } catch {
    return null
  }
}

async function withFallbackLock<T>(uid: string, fn: () => T | Promise<T>): Promise<T> {
  const key = lockFallbackKey(uid)
  for (;;) {
    const ts = readFallback(key)
    if (ts === null || Date.now() - ts >= FALLBACK_LOCK_TIMEOUT_MS) break
    await new Promise((r) => setTimeout(r, FALLBACK_POLL_MS))
  }
  // No await between the check above and this write, so two waiters in one tab cannot both take it.
  const mine = JSON.stringify({ ts: Date.now() })
  try { localStorage.setItem(key, mine) } catch { /* storage full: run anyway */ }
  try {
    return await fn()
  } finally {
    // Only our own key: after 30 s another tab may have taken an expired one, and that one is theirs.
    try { if (localStorage.getItem(key) === mine) localStorage.removeItem(key) } catch { /* nothing to do */ }
  }
}

/** Runs `fn` holding the account's lock, and resolves with its result. Rejects only if `fn` does. */
export async function withAccountLock<T>(uid: string, fn: () => T | Promise<T>): Promise<T> {
  const locks = webLocks()
  if (locks) return (await locks.request(accountLockName(uid), () => fn())) as T
  return withFallbackLock(uid, fn)
}

/**
 * A locked step that waits on the network (K3): it runs under the account's lock and ENDS WHEN ITS SESSION ENDS. The
 * session's end is read when the step is asked for, so a step requested after a sign-out belongs to the next session.
 * Resolves with the step's result, or `SESSION_ENDED` once the session ended first, which releases the lock at once
 * (the step's own promise is left to settle unseen).
 */
export function withSessionLock<T>(uid: string, step: () => Promise<T>): Promise<T | typeof SESSION_ENDED> {
  const end = currentSessionEnd()
  return withAccountLock(uid, () => untilSessionEnds(step(), end))
}
