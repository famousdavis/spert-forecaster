// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// Which sessions a tab of this browser is creating or holds, told by a Web Lock
// named for the session. The browser lets go of a lock when its tab closes or
// crashes, so there is no clock here and nothing to clean up.
//
// The lock says only "leave this session alone". It never says whose the session
// is: that is the creation record's job (ai-session-record.ts).

const lockName = (sessionId: string): string => `spert-forecaster-ai:${sessionId}`

/** Null where the browser has no Web Locks. Nothing is then held, and nobody is seen to hold. */
function lockManager(): LockManager | null {
  const locks = typeof navigator !== 'undefined' ? (navigator as { locks?: LockManager }).locks : undefined
  return typeof locks?.request === 'function' && typeof locks.query === 'function' ? locks : null
}

/** Lets go of a session. Resolves once the browser has released the lock. */
export type LetGo = () => Promise<void>

/**
 * Hold a session until the returned function is called. Resolves once the lock is
 * granted, so an id stored after that is never seen without its holder. Where the
 * lock cannot be had, it resolves too: the start goes on without one.
 */
export async function holdSession(sessionId: string): Promise<LetGo> {
  const locks = lockManager()
  if (!locks) return async () => {}
  let letGo!: () => void
  const until = new Promise<void>((resolve) => { letGo = resolve })
  let released!: Promise<void>
  await new Promise<void>((granted) => {
    released = locks
      .request(lockName(sessionId), { mode: 'shared' }, () => { granted(); return until })
      .catch((err: unknown) => {
        console.error('[AI] Session lock failed:', err)
        granted()
      })
  })
  return () => { letGo(); return released }
}

/** True when a tab of this browser holds this session. A request still waiting is not a holder. */
export async function isSessionHeld(sessionId: string): Promise<boolean> {
  try {
    const { held } = (await lockManager()?.query()) ?? {}
    return !!held?.some((lock) => lock.name === lockName(sessionId))
  } catch (err) {
    console.error('[AI] Session lock query failed:', err)
    return false
  }
}
