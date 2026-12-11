// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

'use client'

import { useCallback, useRef, type RefObject } from 'react'
import type { User } from 'firebase/auth'
import { auth } from '@/shared/firebase/config'
import { decideLegacyStore } from '../lib/decide'
import { awaitsLegacyDecision } from '../lib/keys'

type Report = { uid: string } | null

/**
 * D24 W-Q0 (F1, F2): AUTH'S FIRST REPORT in this page decides a cloud-mode store left from before the release. The
 * provider calls `runDecision` with every report, before handling it.
 *
 * - A user reported → the store is held for its account (`decideLegacyStore({uid})`): the one its `cloudAccountId`
 *   names (FX3), else the reported one. If storage refused the record, and the move one project at a time too
 *   (`'retry'`, FX14), the uid is kept and every later report retries FOR THAT UID, whatever it reports: a held store
 *   never becomes the browser's (F1), even after a Terms sign-out or "Continue without signing in". An unlabelled
 *   store is labelled for the uid before the move, so a reload keeps it held too.
 * - No user reported → an unlabelled store is the browser's own, but only while no user has been reported in this page
 *   and this page has not signed out itself (a null report after "Continue without signing in" or any of this page's
 *   sign-outs is the page's own echo, not auth's answer; the store then waits for a later report, unshown: FX5). A
 *   store whose `cloudAccountId` names an account is held for that account at any report it is decided at (FX3).
 * - Every decision records `live` from auth's FIRST report in this page (FX18), also when a later report decides.
 *
 * `decideAtContinue` (FX15): "Continue without signing in" before any report waits for auth's own answer
 * (`authStateReady`, the state a reload would start from) BEFORE the page signs out, and decides from
 * `auth.currentUser` as a report would: X → held for X; none → the null decision. If auth cannot answer (it rejects),
 * nothing is decided: the store waits, as FX5 left it, logged.
 */
export function useLegacyDecision({ reasonRef, continuedWithoutRef }: {
  reasonRef: RefObject<string | null>
  continuedWithoutRef: RefObject<boolean>
}): { runDecision: (u: User | null) => void; decideAtContinue: () => Promise<void> } {
  const userReportedRef = useRef(false)
  const retryForRef = useRef<string | null>(null)
  /** Auth's first report in this page (`undefined` until there is one). */
  const firstRef = useRef<Report | undefined>(undefined)

  const decide = useCallback((u: User | null, authsAnswer: boolean): void => {
    if (firstRef.current === undefined) firstRef.current = u ? { uid: u.uid } : null
    const first = firstRef.current
    if (u) userReportedRef.current = true
    if (!awaitsLegacyDecision()) {
      retryForRef.current = null
      return
    }
    if (retryForRef.current !== null) {
      if (decideLegacyStore({ uid: retryForRef.current }, Date.now(), first) !== 'retry') retryForRef.current = null
      return
    }
    if (u) {
      if (decideLegacyStore({ uid: u.uid }, Date.now(), first) === 'retry') retryForRef.current = u.uid
      return
    }
    if (!authsAnswer && (userReportedRef.current || reasonRef.current !== null || continuedWithoutRef.current)) return
    decideLegacyStore(null, Date.now(), first)
  }, [reasonRef, continuedWithoutRef])

  const runDecision = useCallback((u: User | null) => decide(u, false), [decide])

  const decideAtContinue = useCallback(async (): Promise<void> => {
    if (!auth || !awaitsLegacyDecision()) return
    try {
      await auth.authStateReady()
    } catch (e) {
      console.warn('[spert-account] auth could not say who is signed in; this browser\'s store waits for its decision:', (e as { code?: string })?.code ?? 'unknown')
      return
    }
    decide(auth.currentUser, true)
  }, [decide])

  return { runDecision, decideAtContinue }
}
