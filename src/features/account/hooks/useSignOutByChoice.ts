// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

'use client'

import { useCallback, type Dispatch, type RefObject, type SetStateAction } from 'react'
import type { User } from 'firebase/auth'
import { signedOutAnnouncement } from '@/shared/lib/spert-account'
import { FC_WORDS } from '../lib/words'
import { goHome } from '../lib/navigation'
import { clearInviteToken } from '../lib/inviteToken'
import { SESSION_ENDED, currentSessionEnd, untilSessionEnds } from '../lib/sessionEnd'
import { flush } from '../lib/writeRegistry'
import { blurAndCommit } from '../lib/authSteps'
import { runSharedSteps, unsentNow } from '../lib/sessionSteps'

/** The sign-out flush's bound (§8.1). */
export const FLUSH_TIMEOUT_MS = 5000

export interface UnsentQuestionState { canKeep: boolean; lost: boolean }

/**
 * §8.1, a sign-out by choice, and §9.1's "Continue without signing in" (a sign-out by choice that keeps the invite
 * token). Flush (≤ 5 s, a focused field committed first); anything failed, unsettled or still waiting opens I9's
 * question; then the shared steps, the browser's store, the announcement, the Projects tab.
 *
 * This runs outside the provider's auth chain (a restore's Terms read may hold the chain, and "Continue without signing
 * in" must end it). Firebase calls the auth listener with `null` BEFORE `signOut` resolves (§8 step 5), so while the
 * shared steps run, `ownSignOutRef` is set and the provider ignores that null: THIS caller settles signed out, after
 * its shared steps have returned.
 */
export function useSignOutByChoice({ lastUserRef, reasonRef, ownSignOutRef, continuedWithoutRef, decideAtContinue, settleSignedOut, setUnsent, setSigningOut, setAnnouncement }: {
  lastUserRef: RefObject<User | null>
  reasonRef: RefObject<'choice' | 'terms' | 'elsewhere' | null>
  ownSignOutRef: RefObject<boolean>
  continuedWithoutRef: RefObject<boolean>
  /** FX15: decides a store awaiting auth's first report from auth's own answer, before this page signs out. */
  decideAtContinue: () => Promise<void>
  settleSignedOut: () => Promise<void>
  setUnsent: Dispatch<SetStateAction<UnsentQuestionState | null>>
  setSigningOut: Dispatch<SetStateAction<boolean>>
  setAnnouncement: Dispatch<SetStateAction<string | null>>
}) {
  /** §8.1 after the flush (or the question): hold if asked, clear the token, the shared steps, the announcement. */
  const completeSignOut = useCallback(async (keep: boolean, keepInvite: boolean): Promise<void> => {
    const uid = lastUserRef.current?.uid ?? null
    const hold = keep ? unsentNow() : undefined
    if (!keepInvite) clearInviteToken()
    setSigningOut(true)
    ownSignOutRef.current = true
    try {
      await runSharedSteps({
        uid, hold, removeHint: true, byChoice: true, signOut: true,
        beforeSignOut: () => { reasonRef.current = 'choice' },
      })
      await settleSignedOut()
    } finally {
      ownSignOutRef.current = false
    }
    setUnsent(null)
    setSigningOut(false)
    setAnnouncement(signedOutAnnouncement(FC_WORDS))
    goHome()
  }, [lastUserRef, reasonRef, ownSignOutRef, settleSignedOut, setUnsent, setSigningOut, setAnnouncement])

  const signOutByChoice = useCallback(async (): Promise<'done' | 'unsent'> => {
    // No reason is recorded during the flush or while the question is open (v0.62.1): until completeSignOut tells
    // Firebase, a null event is a sign-out this page did not start (§8.3).
    const ended = currentSessionEnd()
    setSigningOut(true)
    await blurAndCommit()
    const r = await untilSessionEnds(flush(FLUSH_TIMEOUT_MS), ended)
    if (r === SESSION_ENDED) return 'done'
    const now = unsentNow()
    if (r.failed.length > 0 || r.unsettled.length > 0 || now.ids.length > 0 || now.lost) {
      setUnsent({ canKeep: now.ids.length > 0, lost: now.lost })
      setSigningOut(false)
      return 'unsent'
    }
    await completeSignOut(false, false)
    return 'done'
  }, [completeSignOut, setSigningOut, setUnsent])

  const resolveUnsent = useCallback(async (choice: 'stay' | 'keep' | 'anyway'): Promise<void> => {
    if (choice === 'stay') {
      setUnsent(null)
      return
    }
    await completeSignOut(choice === 'keep', false)
  }, [completeSignOut, setUnsent])

  const continueWithoutSigningIn = useCallback(async (): Promise<void> => {
    // §9.1: a sign-out by choice that keeps the invite token. FX15: a store awaiting auth's first report is decided
    // first, from auth's own answer (the SDK's sign-out queues behind the same initialisation, so this adds no wait).
    continuedWithoutRef.current = true
    setSigningOut(true)
    await decideAtContinue()
    await completeSignOut(false, true)
  }, [completeSignOut, continuedWithoutRef, decideAtContinue, setSigningOut])


  return { signOutByChoice, resolveUnsent, continueWithoutSigningIn }
}
