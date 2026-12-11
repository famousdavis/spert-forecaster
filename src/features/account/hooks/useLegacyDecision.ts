// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

'use client'

import { useCallback, useRef, type RefObject } from 'react'
import type { User } from 'firebase/auth'
import { decideLegacyStore } from '../lib/decide'
import { awaitsLegacyDecision } from '../lib/keys'

/**
 * D24 W-Q0 (F1, F2): AUTH'S FIRST REPORT in this page decides a cloud-mode store left from before the release. The
 * provider calls the returned function with every report, before handling it.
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
 */
export function useLegacyDecision({ reasonRef, continuedWithoutRef }: {
  reasonRef: RefObject<string | null>
  continuedWithoutRef: RefObject<boolean>
}): (u: User | null) => void {
  const userReportedRef = useRef(false)
  const retryForRef = useRef<string | null>(null)
  return useCallback((u: User | null) => {
    if (u) userReportedRef.current = true
    if (!awaitsLegacyDecision()) {
      retryForRef.current = null
      return
    }
    if (retryForRef.current !== null) {
      if (decideLegacyStore({ uid: retryForRef.current }) !== 'retry') retryForRef.current = null
      return
    }
    if (u) {
      if (decideLegacyStore({ uid: u.uid }) === 'retry') retryForRef.current = u.uid
      return
    }
    if (userReportedRef.current || reasonRef.current !== null || continuedWithoutRef.current) return
    decideLegacyStore(null)
  }, [reasonRef, continuedWithoutRef])
}
