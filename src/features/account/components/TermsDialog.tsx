// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

'use client'

import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  CLOSE, TERMS_ACCEPT, TERMS_CANCEL, TERMS_CHECKBOX, TERMS_TITLE, termsSentence,
} from '@/shared/lib/spert-account'
import { modalSurfaceProps } from '@/shared/lib/modal-surface'
import { useDialogFocus } from '@/shared/hooks/useDialogFocus'
import { useScrollLock } from '@/shared/hooks/useScrollLock'
import { FC_WORDS } from '../lib/words'
import { Segments } from './Segments'
import { BACKDROP, BTN_PRIMARY, BTN_SECONDARY, CLOSE_X, LINK, OVERLAY, PANEL, TEXT, TITLE } from './styles'

interface TermsDialogProps {
  onAccept: () => void
  onCancel: () => void
}

/**
 * The Terms dialog (ACCOUNT-CONTRACT §6.1), one in all seven apps, in the module's words: the legal sentence (O11) with
 * its two links inline, the checkbox, "Cancel" and "Enable Cloud Storage" (disabled until ticked), and a ×. Escape, ×,
 * the backdrop and Cancel cancel, and show nothing. It blocks the page; the popup opens only after the person agrees.
 *
 * Mounted only while shown (each appearance is a fresh mount, so the box starts unticked). Focus opens on Cancel, the
 * safer default, and goes back to the sign-in button that opened it. Its Escape and Tab run in the capture phase and
 * stop there, so the Account dialog beneath it never sees those keys. Portalled to the body, so it is never inside the
 * Account dialog's or a notice's box.
 */
export function TermsDialog({ onAccept, onCancel }: TermsDialogProps) {
  const [agreed, setAgreed] = useState(false)
  const dialogRef = useRef<HTMLDivElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const titleId = useId()
  const descId = useId()

  useDialogFocus(true, () => cancelRef.current)
  useScrollLock()

  const onKey = useCallback((e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      onCancel()
      return
    }
    if (e.key !== 'Tab') return
    e.stopPropagation()
    const items = [...(dialogRef.current?.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input') ?? [])]
    const first = items[0]
    const last = items[items.length - 1]
    if (!first || !last) return
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault()
      first.focus()
    }
  }, [onCancel])

  useEffect(() => {
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [onKey])

  return createPortal(
    <div {...modalSurfaceProps} className={OVERLAY} role="presentation">
      <div className={BACKDROP} onClick={onCancel} aria-hidden="true" />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        className={PANEL}
      >
        <div className="flex items-start justify-between gap-4">
          <h2 id={titleId} className={TITLE}>{TERMS_TITLE}</h2>
          <button type="button" onClick={onCancel} aria-label={CLOSE} className={CLOSE_X}>×</button>
        </div>
        <p id={descId} className={TEXT}>
          <Segments value={termsSentence(FC_WORDS)} linkClassName={LINK} />
        </p>
        <label className="flex items-start gap-2 cursor-pointer">
          <input
            type="checkbox"
            name="tosAgree"
            checked={agreed}
            onChange={(e) => setAgreed(e.target.checked)}
            className="mt-0.5 cursor-pointer"
          />
          <span className={TEXT}>{TERMS_CHECKBOX}</span>
        </label>
        <div className="flex justify-end gap-3">
          <button ref={cancelRef} type="button" onClick={onCancel} className={BTN_SECONDARY}>{TERMS_CANCEL}</button>
          <button type="button" onClick={onAccept} disabled={!agreed} className={BTN_PRIMARY}>{TERMS_ACCEPT}</button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
