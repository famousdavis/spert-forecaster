// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

'use client'

import { useEffect, useRef, useState } from 'react'

import { AI_PRIVACY_URL } from '../constants'
import { TOS_URL } from '@/features/auth/lib/tos'
import { modalSurfaceProps } from '@/shared/lib/modal-surface'
import { useDialogFocus } from '@/shared/hooks/useDialogFocus'
import { useScrollLock } from '@/shared/hooks/useScrollLock'

interface ConnectAiConsentModalProps {
  open: boolean
  onCancel: () => void
  onConfirm: (consentRead: boolean) => void
  /** Where focus goes when the modal closes (v0.50.4): the launcher's button. */
  returnFocusTo?: () => HTMLElement | null
}

/**
 * The consent gate shown before a pairing is created.
 *
 * Read Mode is the only toggle. There is no write consent to grant: the
 * session is created with writes refused, permanently, and the server
 * enforces that independently of anything this dialog records.
 */
export function ConnectAiConsentModal({
  open, onCancel, onConfirm, returnFocusTo,
}: ConnectAiConsentModalProps) {
  const [consentRead, setConsentRead] = useState(true)
  // v0.50.4: open, focus goes to the modal itself, so its title is read; closed, back to the
  // launcher. Escape cancels, as in every other dialog here; preventDefault so an import preview
  // behind it does not cancel too (modal-surface.ts). Before, it had neither.
  const dialogRef = useRef<HTMLDivElement>(null)
  useDialogFocus(open, () => dialogRef.current, returnFocusTo)
  // The page does not scroll behind the modal while it is open (the shared counted lock, v0.54.0; none before)
  useScrollLock(open)
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      onCancel()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open, onCancel])

  if (!open) return null

  return (
    <div
      {...modalSurfaceProps}
      ref={dialogRef}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 focus:outline-none"
      role="dialog"
      aria-modal="true"
      aria-labelledby="connect-ai-consent-title"
      tabIndex={-1}
    >
      <div className="w-full max-w-lg rounded-lg bg-white p-6 shadow-xl dark:bg-gray-800">
        <h3
          id="connect-ai-consent-title"
          className="text-lg font-semibold text-spert-text dark:text-gray-100"
        >
          Connect an AI assistant
        </h3>

        <div className="mt-4 space-y-3 text-sm text-spert-text dark:text-gray-300">
          <p>
            This lets an AI assistant — Claude, ChatGPT, Copilot, Gemini and
            others — read the project you have open so it can explain your
            forecast, and answer questions about what the numbers mean.
          </p>
          <p className="font-medium">
            The connection is read-only. The AI cannot change anything in
            SPERT&nbsp;Forecaster.
          </p>

          <label className="flex items-start gap-3 rounded border border-spert-border p-3 dark:border-gray-600">
            <input
              type="checkbox"
              name="aiReadMode"
              checked={consentRead}
              onChange={(e) => setConsentRead(e.target.checked)}
              className="mt-1"
            />
            <span>
              <span className="font-medium">Read Mode</span>
              <span className="block text-spert-text-muted dark:text-gray-400">
                Upload a copy of the currently open project to SPERT&apos;s cloud
                so the assistant can read it. Without this, the assistant can
                still explain how forecasting works, but cannot see your data.
                You can turn Read Mode off at any time, which deletes the
                uploaded copy.
              </span>
            </span>
          </label>

          <ul className="list-disc space-y-1 pl-5 text-spert-text-muted dark:text-gray-400">
            <li>
              Only the project you have open is uploaded. If you open another,
              it replaces the copy and is shared instead.
            </li>
            <li>
              The copy is deleted when you disconnect, turn Read Mode off, sign
              in or sign out. If the relay server cannot be reached at that
              moment, it is deleted later.
            </li>
            <li>
              Read Mode uploads the copy whether or not you are signed in.
            </li>
            <li>
              The connection expires seven days after it was last used, and 30
              days after you connected at the latest. The copy is deleted soon
              after.
            </li>
          </ul>
        </div>

        <p className="mt-6 text-xs text-spert-text-muted dark:text-gray-400">
          By pressing Connect, you agree to the{' '}
          <a
            href={TOS_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="text-xs text-blue-600 hover:underline dark:text-blue-400"
          >
            Terms of Service
          </a>
          .
        </p>

        <div className="mt-3 flex items-center justify-between gap-4">
          <a
            href={AI_PRIVACY_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="text-xs text-blue-600 hover:underline dark:text-blue-400"
          >
            AI privacy notice
          </a>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onCancel}
              className="rounded border border-spert-border px-4 py-2 text-sm dark:border-gray-600 dark:text-gray-200"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => onConfirm(consentRead)}
              className="rounded bg-spert-blue px-4 py-2 text-sm font-medium text-white"
            >
              Connect
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
