// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

'use client'

import { useEffect, type RefObject } from 'react'

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])'

/**
 * The Account dialog's keyboard (ACCOUNT-CONTRACT §5). Focus moves to the title whenever `focusKey` changes while the
 * dialog is shown: every opening, and a switch of view (signing in or out inside it removes the button that had
 * focus). Escape calls `onEscape` (handled: `preventDefault`, as every modal surface does); Tab stays inside. While
 * `suspended` (the Terms dialog is open over it) the keys are the Terms dialog's.
 */
export function useAccountDialogKeys(
  dialogRef: RefObject<HTMLElement | null>,
  titleRef: RefObject<HTMLElement | null>,
  shown: boolean,
  onEscape: () => void,
  suspended: boolean,
  focusKey: unknown,
): void {
  useEffect(() => {
    if (shown) titleRef.current?.focus()
  }, [shown, titleRef, focusKey])

  useEffect(() => {
    if (!shown) return
    const onKey = (e: KeyboardEvent) => {
      const d = dialogRef.current
      if (!d || suspended) return
      if (e.key === 'Escape') {
        e.preventDefault()
        onEscape()
        return
      }
      if (e.key !== 'Tab') return
      const items = [...d.querySelectorAll<HTMLElement>(FOCUSABLE)]
      const first = items[0]
      const last = items[items.length - 1]
      if (!first || !last) return
      const active = document.activeElement
      // The title (tabindex -1) is not in the list: Shift+Tab from it would leave the dialog.
      const at = active instanceof HTMLElement ? items.indexOf(active) : -1
      if (e.shiftKey && (at <= 0 || !d.contains(active))) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && (active === last || !d.contains(active))) {
        e.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [shown, dialogRef, onEscape, suspended])
}
