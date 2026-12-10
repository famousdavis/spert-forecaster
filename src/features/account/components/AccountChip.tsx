// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

'use client'

import type { Ref } from 'react'
import { useAuth } from '@/shared/providers/AuthProvider'
import { useAccountStatus } from '../lib/session-store'
import {
  CHIP_LOCAL_ONLY, CHIP_RESTORING_TEXT, CHIP_SIGN_IN, chipAccessibleName, chipFirstName,
} from '@/shared/lib/spert-account'

interface AccountChipProps {
  onOpen: () => void
  /** The chip's one button, in every state: the Account dialog returns focus to it when it closes. */
  buttonRef?: Ref<HTMLButtonElement>
}

/** The avatar's fill: white initials on it measure 4.55 : 1. Used only as the avatar's background. */
const BRAND = '#0070f3'

function CloudIcon() {
  // currentColor: the action segment draws it in the frame's link colour (5.25 / 6.73 : 1).
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <path
        d="M19.35 10.04A7.49 7.49 0 0 0 12 4C9.11 4 6.6 5.64 5.35 8.04A5.994 5.994 0 0 0 0 14c0 3.31 2.69 6 6 6h13c2.76 0 5-2.24 5-5 0-2.64-2.05-4.78-4.65-4.96z"
        fill="currentColor"
      />
    </svg>
  )
}

function LockIcon() {
  // currentColor in the state segment's muted colour, never a fixed grey (#9CA3AF measured 2.54 on white).
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <rect x="3" y="11" width="18" height="11" rx="2" stroke="currentColor" strokeWidth="2" />
      <path d="M7 11V7a5 5 0 0 1 10 0v4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  )
}

/*
 * The account chip (ACCOUNT-CONTRACT §4; FRAME §3, §6, §7 fix its geometry), on the frame's `.sf-chip`, last in the
 * brand row. ONE button in every state, so the Account dialog's focus return always finds it:
 *
 *   Restoring   the box, muted "Account", no icon, no action segment; named "Account, checking sign-in";
 *               aria-disabled, and a click does nothing; never hidden
 *   Signed out  lock · "Local only" │ "Sign in"; named "Sign in"; opens the Account dialog
 *   Signed in   22 px avatar · first name │ cloud; named "Signed in as ‹first›. Open account."; opens the dialog
 *
 * The status is the session store's (`useSyncExternalStore`): the server renders Restoring when the build has Firebase,
 * Signed out when it has none, so a build with no Firebase shows Signed out at once. It never navigates.
 * `data-sf-account="1"` is the adoption marker frame-check looks for (§15.2). The colours are the frame's: the state
 * segment muted, the action segment the link colour (`AccountChip.contrast.test.tsx`).
 */
export function AccountChip({ onOpen, buttonRef }: AccountChipProps) {
  const status = useAccountStatus()
  const { user } = useAuth()
  const signedIn = status === 'signedIn' && user !== null
  const first = signedIn ? chipFirstName(user.displayName, user.email) : ''

  if (status === 'restoring') {
    return (
      <button
        type="button"
        ref={buttonRef}
        aria-disabled="true"
        aria-label={chipAccessibleName('restoring', '')}
        onClick={(e) => e.preventDefault()}
        className="sf-chip"
        data-sf="chip"
        data-sf-account="1"
      >
        <span className="sf-chip-state">
          <span>{CHIP_RESTORING_TEXT}</span>
        </span>
      </button>
    )
  }

  return (
    <button
      type="button"
      ref={buttonRef}
      onClick={onOpen}
      aria-haspopup="dialog"
      aria-label={signedIn ? chipAccessibleName('signedIn', first) : chipAccessibleName('signedOut', '')}
      className="sf-chip"
      data-sf="chip"
      data-sf-account="1"
    >
      {signedIn ? (
        <>
          <span className="sf-chip-state">
            <span
              className="flex w-[22px] h-[22px] shrink-0 items-center justify-center rounded-full text-white text-[11px] font-medium"
              style={{ backgroundColor: BRAND }}
            >
              {(first.charAt(0) || '?').toUpperCase()}
            </span>
            <span className="font-medium text-gray-900 dark:text-gray-100">{first}</span>
          </span>
          <span className="sf-chip-act"><CloudIcon /></span>
        </>
      ) : (
        <>
          <span className="sf-chip-state">
            <LockIcon />
            <span>{CHIP_LOCAL_ONLY}</span>
          </span>
          <span className="sf-chip-act">{CHIP_SIGN_IN}</span>
        </>
      )}
    </button>
  )
}
