// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import type { User } from 'firebase/auth'
import {
  TOS_VERSION, cacheTos, isTosCached, readTosAcceptance, writeToSAcceptanceOrThrow,
} from '@/features/auth/lib/tos'
import { syncBus } from '@/shared/firebase/sync-bus'
import { TOS_PENDING_KEY, lsRemove, lsSetJSON, readTosPending } from './keys'
import { sessionGeneration } from './sessionEnd'

/**
 * The account's sign-in steps outside React (ACCOUNT-CONTRACT §6, §9.1; Story Map's `authSteps.ts`): the Terms check,
 * the acceptance record, and ending a Connect AI pairing.
 */

export type TermsPass = 'local' | 'read' | 'pending'

const providerOf = (u: User): string => u.providerData?.[0]?.providerId || 'unknown'

/** A pending acceptance write of the CURRENT version for this uid (K6). */
export function isPendingCurrentFor(uid: string): boolean {
  const p = readTosPending()
  return p !== null && p !== '*' && p.uid === uid && p.version === TOS_VERSION
}

/** An interactive sign-in owes the record: `{uid, version}` (K6). */
export function setTosPending(uid: string): void {
  lsSetJSON(TOS_PENDING_KEY, { uid, version: TOS_VERSION })
}

export function clearTosPending(): void {
  lsRemove(TOS_PENDING_KEY)
}

/**
 * The Terms check (§9.1; K6, O8). Passes with no read on a current stored acceptance or a pending write of the
 * current version for this uid; otherwise reads `users/{uid}`: current → cached (only while `gen` is still the session's
 * generation, -06); unreadable → let through with no notice (checked again next load); missing or outdated →
 * `'not-current'` (the caller signs out, §8.2). It never awaits a write. The boot's `tosPending '*'` is consumed here at
 * the first settle: with a current stored acceptance the record is written once, unawaited; it is never a pass.
 */
export async function termsCheck(u: User, interactive: boolean, gen: number): Promise<TermsPass | 'not-current'> {
  if (readTosPending() === '*') {
    clearTosPending()
    if (isTosCached()) {
      writeToSAcceptanceOrThrow(u.uid, providerOf(u)).catch((e: unknown) => {
        console.error('[spert-account] the acceptance record was not written:', e instanceof Error ? e.message : 'unknown')
      })
    }
  }
  if (interactive || isTosCached()) return 'local'
  if (isPendingCurrentFor(u.uid)) return 'pending'
  const read = await readTosAcceptance(u.uid)
  if (read === 'current' && sessionGeneration() === gen) cacheTos()
  if (read === 'not-current') return 'not-current'
  return 'read'
}

/**
 * The acceptance record after settling, unawaited (§6.3). Success clears this uid's `tosPending`; a failure keeps it
 * (retried after the next settle) and calls `onFailed` (`spert/setup-failed`). The person stays signed in.
 */
export function writeAcceptanceRecord(u: User, onFailed: () => void): void {
  writeToSAcceptanceOrThrow(u.uid, providerOf(u)).then(
    () => {
      if (isPendingCurrentFor(u.uid)) clearTosPending()
    },
    (e: unknown) => {
      console.error('[spert-account] the acceptance record was not written:', e instanceof Error ? e.message : 'unknown')
      onFailed()
    },
  )
}

/** End the Connect AI pairing (its snapshot, then its session), in the background (§6.2 step 2, §8 step 2). */
export function endConnectAi(): void {
  syncBus.emit({ type: 'ai:session-teardown', reason: 'signout' })
}

/** Lets a macrotask pass, so a blurred field's commit (a React update) lands before what follows. */
export const nextTask = (): Promise<void> => new Promise<void>((resolve) => setTimeout(resolve, 0))

/** A focused field's draft commits on blur (§8.1 C8): blur it, then let its update land. */
export async function blurAndCommit(): Promise<void> {
  if (typeof document !== 'undefined') {
    const active = document.activeElement
    if (active instanceof HTMLElement) active.blur()
  }
  await nextTask()
}
