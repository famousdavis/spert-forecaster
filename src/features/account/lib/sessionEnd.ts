// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * When the account session ends (ACCOUNT-CONTRACT §7.1 K3, §8 step 2, §9.1 C1; Story Map's `sessionEnd.ts`). The shared
 * steps call `endSession()` first, at every kind of sign-out and at a change of person.
 *
 * - A step that holds the account's lock and waits on the network races each wait against its session's end
 *   (`untilSessionEnds`, `withSessionLock` in `lock.ts`): a write of an ended Firestore instance never settles, and Web
 *   Locks are origin-wide, so without this a step in flight at a sign-out would hold the lock for every tab.
 * - The sign-in handler takes `sessionGeneration()` after the change-of-person step and checks it after every await:
 *   a session that ended meanwhile never settles (C1).
 *
 * Page memory only.
 */

let generation = 0
let resolveEnded: () => void = () => {}
let ended: Promise<void> = new Promise<void>((r) => { resolveEnded = r })

/** Rises by one at every session end. */
export function sessionGeneration(): number {
  return generation
}

/** The current session's end: resolves when `endSession()` next runs. */
export function currentSessionEnd(): Promise<void> {
  return ended
}

/** The session ends: everything racing it gives up, and the next session gets a new signal. */
export function endSession(): void {
  generation++
  const done = resolveEnded
  ended = new Promise<void>((r) => { resolveEnded = r })
  done()
}

/** What `untilSessionEnds` resolves with when the session ended first. */
export const SESSION_ENDED: unique symbol = Symbol('session-ended')

/**
 * `p`'s value, or `SESSION_ENDED` if `end` (a session's `currentSessionEnd()`, read when its step began) resolves
 * first. A later rejection of `p` is handled here, so it never surfaces as unhandled.
 */
export function untilSessionEnds<T>(p: Promise<T>, end: Promise<void>): Promise<T | typeof SESSION_ENDED> {
  p.catch(() => {})
  return Promise.race<T | typeof SESSION_ENDED>([p, end.then((): typeof SESSION_ENDED => SESSION_ENDED)])
}
