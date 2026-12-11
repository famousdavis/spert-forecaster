// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

'use client'

import { useCallback, type Dispatch, type RefObject, type SetStateAction } from 'react'
import type { User } from 'firebase/auth'
import { browserViewUnread, getPersistTarget } from '../lib/persistTarget'
import { setSession, useSessionStore } from '../lib/session-store'
import { cleanUpSignedOutLoad, showBrowserStore } from '../lib/sessionSteps'

/**
 * Settling signed out (§8 step 6, §9.3): the stores read this browser's own records again (also when the page already
 * showed them, if a session's reset has emptied memory since: a Terms sign-out at a settle with no hint), then the
 * status becomes `signedOut`, so nothing renders the browser's projects before they are in memory. A null event on a load never
 * signed in (no settled user, no reason of this page's) is §9.3's: it removes the hint, the acceptance, `tosPending`,
 * every session change log and the orphaned records first.
 */
export function useSignedOutSettle({ lastUserRef, reasonRef, continuedWithoutRef, setUser, setRestoreTimedOut }: {
  lastUserRef: RefObject<User | null>
  reasonRef: RefObject<string | null>
  continuedWithoutRef: RefObject<boolean>
  setUser: Dispatch<SetStateAction<User | null>>
  setRestoreTimedOut: Dispatch<SetStateAction<boolean>>
}) {
  const settleSignedOut = useCallback(async (): Promise<void> => {
    lastUserRef.current = null
    setUser(null)
    if (useSessionStore.getState().status !== 'signedOut' || getPersistTarget() !== 'browser' || browserViewUnread()) await showBrowserStore()
    setSession('signedOut', null)
    setRestoreTimedOut(false)
  }, [lastUserRef, setUser, setRestoreTimedOut])

  /** A null event with no settled user, or after this page's own sign-out has settled (Terms; a late echo). */
  const onNullEventBase = useCallback(async (): Promise<void> => {
    if (!lastUserRef.current && reasonRef.current === null) cleanUpSignedOutLoad()
    continuedWithoutRef.current = false
    await settleSignedOut()
  }, [lastUserRef, reasonRef, continuedWithoutRef, settleSignedOut])

  return { settleSignedOut, onNullEventBase }
}
