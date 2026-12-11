// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

'use client'

import { createContext, useContext, type ReactNode } from 'react'
import {
  CONTINUE_WITHOUT_SIGNING_IN, RESTORE_TIMEOUT_TEXT, TRY_AGAIN, unreachableText,
} from '@/shared/lib/spert-account'
import { FC_WORDS } from '../lib/words'
import { Segments } from './Segments'
import { BTN_SECONDARY } from './styles'

/** The project body's box while it waits (the frame's loading state, FRAME §7): the frame and heading row stay. */
export const WAIT_BOX =
  'mx-auto mt-12 max-w-md rounded-lg border border-gray-200 dark:border-gray-700 p-6 text-center text-gray-600 dark:text-gray-300'

/**
 * FX20: whether a waiting body announces itself. A page that shows the same waiting body in several places (Settings:
 * its account-held sections and Export Projects) announces it once: the repeats are shown inside `QuietWait`, with no
 * live region, so a screen reader hears the line once.
 */
const AnnounceWait = createContext(true)

/** Shows `children`'s waiting bodies without a live region: the same line is announced elsewhere on the page (FX20). */
export function QuietWait({ children }: { children: ReactNode }) {
  return <AnnounceWait.Provider value={false}>{children}</AnnounceWait.Provider>
}

/** A waiting body's live-region attributes (`live`), or none inside `QuietWait` (FX20). */
export function useWaitLive<T extends object>(live: T): T | Record<string, never> {
  const announce = useContext(AnnounceWait)
  return announce ? live : {}
}

const ALERT = { role: 'alert' } as const

/**
 * §9.1: past the 8 s bound on a restore, the body shows "Couldn't check your sign-in." with "Try again" (the wait
 * starts again) and "Continue without signing in" (a sign-out by choice that keeps the invite token).
 */
export function RestoreTimeoutBody({ onTryAgain, onContinue }: { onTryAgain: () => void; onContinue: () => void }) {
  const live = useWaitLive(ALERT)
  return (
    <div {...live} className={WAIT_BOX} data-account-body="timeout">
      <p>{RESTORE_TIMEOUT_TEXT}</p>
      <div className="mt-4 flex flex-wrap justify-center gap-3">
        <button type="button" onClick={onTryAgain} className={BTN_SECONDARY}>{TRY_AGAIN}</button>
        <button type="button" onClick={onContinue} className={BTN_SECONDARY}>{CONTINUE_WITHOUT_SIGNING_IN}</button>
      </div>
    </div>
  )
}

/**
 * §9.4 (I11): signed in, settled, and the account's first load fails. Never an empty list. The sync retries by itself
 * with no click (`useCloudSync`'s backoff, R3), so "will keep trying" is true; "Try again" wakes it at once.
 */
export function UnreachableBody({ onTryAgain }: { onTryAgain: () => void }) {
  const live = useWaitLive(ALERT)
  return (
    <div {...live} className={WAIT_BOX} data-account-body="unreachable">
      <p><Segments value={unreachableText(FC_WORDS)} /></p>
      <div className="mt-4 flex flex-wrap justify-center gap-3">
        <button type="button" onClick={onTryAgain} className={BTN_SECONDARY}>{TRY_AGAIN}</button>
      </div>
    </div>
  )
}
