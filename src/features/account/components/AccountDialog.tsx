// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

'use client'

import { useCallback, useId, useRef } from 'react'
import {
  ACCOUNT_SIGNED_IN_TITLE, ACCOUNT_SIGNED_OUT_TITLE, CLOSE, accountSignedOutText,
} from '@/shared/lib/spert-account'
import { useAuth } from '@/shared/providers/AuthProvider'
import { modalSurfaceProps } from '@/shared/lib/modal-surface'
import { useDialogFocus } from '@/shared/hooks/useDialogFocus'
import { useScrollLock } from '@/shared/hooks/useScrollLock'
import { FC_WORDS } from '../lib/words'
import { useAccountStatus } from '../lib/session-store'
import { useCandidates } from '../lib/candidates'
import { useSignIn } from '../hooks/useSignIn'
import { useAccountDialogKeys } from '../hooks/useAccountDialogKeys'
import { AccountSignedIn } from './AccountSignedIn'
import { SignInChoices } from './SignInChoices'
import { Segments } from './Segments'
import { BACKDROP, CLOSE_X, OVERLAY, PANEL, TEXT, TITLE } from './styles'

interface AccountDialogProps {
  open: boolean
  onClose: () => void
  /** The chip, read when the dialog closes: focus goes back to it (§5, §8.1). */
  returnFocusTo: () => HTMLElement | null
}

/**
 * The Account dialog (ACCOUNT-CONTRACT §5), the chip's one dialog: `role="dialog"`, modal, labelled by its title,
 * `data-sf="account"` (frame-check's account screen, §15.3). Focus starts on the title (tabindex -1) at EVERY
 * opening, and again when the view switches; ×, Escape and the backdrop close it, and focus goes back to the chip.
 * It has no radios and no settings. It stays open through a sign-in, switching to its signed-in view.
 *
 * While a popup is open, a sign-out runs, or the Terms dialog is over it, Escape and the backdrop do nothing. While I9's
 * question is open (§8.1), Escape chooses its default, "Stay signed in", and × or the backdrop choose it and close the
 * dialog. A sign-out that completes closes the dialog, and focus goes to the chip; the announcement is
 * AccountAnnouncer's.
 *
 * Hidden (never closed) while the session restores: a change of person passes through restoring.
 */
export function AccountDialog({ open, onClose, returnFocusTo }: AccountDialogProps) {
  const status = useAccountStatus()
  const { user, signOutByChoice, resolveUnsent, unsent, signingOut, signingIn, setupFailed } = useAuth()
  const candidates = useCandidates()
  const control = useSignIn()
  const dialogRef = useRef<HTMLDivElement>(null)
  const titleRef = useRef<HTMLHeadingElement>(null)
  const titleId = useId()
  const signedIn = status === 'signedIn' && user !== null
  const shown = open && status !== 'restoring'
  const busy = signingOut || signingIn !== null

  const close = useCallback(() => {
    if (unsent) void resolveUnsent('stay')
    onClose()
  }, [unsent, resolveUnsent, onClose])

  const onEscape = useCallback(() => {
    if (unsent) void resolveUnsent('stay')
    else if (!busy) onClose()
  }, [unsent, resolveUnsent, busy, onClose])

  // Focus goes back to the chip on close (useDialogFocus); the title takes it at each opening (useAccountDialogKeys).
  useDialogFocus(shown, () => null, returnFocusTo)
  useScrollLock(shown)
  useAccountDialogKeys(dialogRef, titleRef, shown, onEscape, control.termsOpen, signedIn)

  if (!shown) return null

  const handleSignOut = async () => {
    if ((await signOutByChoice()) === 'done') onClose()
  }
  const choose = async (c: 'stay' | 'keep' | 'anyway') => {
    await resolveUnsent(c)
    if (c !== 'stay') onClose()
  }

  return (
    <div {...modalSurfaceProps} className={OVERLAY} role="presentation">
      <div className={BACKDROP} onClick={() => { if (!busy && !control.termsOpen) close() }} aria-hidden="true" />
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby={titleId} data-sf="account" className={PANEL}>
        <div className="flex items-start justify-between gap-4">
          <h2 id={titleId} ref={titleRef} tabIndex={-1} className={TITLE}>
            {signedIn ? ACCOUNT_SIGNED_IN_TITLE : ACCOUNT_SIGNED_OUT_TITLE}
          </h2>
          <button type="button" onClick={close} aria-label={CLOSE} className={CLOSE_X}>×</button>
        </div>
        {signedIn && user ? (
          <AccountSignedIn
            user={user}
            candidates={candidates}
            setupFailed={setupFailed}
            signingOut={signingOut}
            unsent={unsent}
            onSignOut={() => void handleSignOut()}
            onChoose={(c) => void choose(c)}
          />
        ) : (
          <>
            <p className={TEXT}><Segments value={accountSignedOutText(FC_WORDS)} /></p>
            <SignInChoices control={control} />
          </>
        )}
      </div>
    </div>
  )
}
