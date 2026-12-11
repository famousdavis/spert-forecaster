// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

'use client'

import { useId } from 'react'
import {
  CLOSE, KEEP_A_COPY, KEEP_A_COPY_NOTE, REASON_FAILED, couldNotMoveText, movedText,
} from '@/shared/lib/spert-account'
import { FC_WORDS, prefsNotCarriedText } from '../lib/words'
import type { MoveResult } from '../lib/upload'
import { BTN_PRIMARY, MUTED, TEXT } from './styles'

/** The result screen's figures (§7.4). A move skipped because the item changed since an earlier attempt did not go through. */
export function summarise(results: readonly MoveResult[]): { moved: number; prefsRefused: number; failed: { name: string; reason: string }[] } {
  const out = { moved: 0, prefsRefused: 0, failed: [] as { name: string; reason: string }[] }
  for (const r of results) {
    if (r.status === 'moved') {
      out.moved++
      if (r.prefsRefused) out.prefsRefused++
    } else if (r.status === 'failed') {
      out.failed.push({ name: r.name, reason: r.reason })
    } else if (r.why === 'changed-since-attempt') {
      out.failed.push({ name: r.name, reason: REASON_FAILED })
    }
  }
  return out
}

/**
 * The move's result (ACCOUNT-CONTRACT §7.4): "Moved ‹N› …", "Keep a copy in this browser" (unticked: the default is
 * not to keep one), W-2 when the cap refused colours and archives (P7), the projects that couldn't be moved with
 * their reasons, and "Close". Close removes the moved copies on a fingerprint match only (the caller's).
 */
export function UploadResult({ results, email, keep, setKeep, onClose }: {
  results: readonly MoveResult[]
  email: string
  keep: boolean
  setKeep: (v: boolean) => void
  onClose: () => void
}) {
  const keepId = useId()
  const s = summarise(results)
  return (
    <div className={`space-y-3 ${TEXT}`}>
      {s.moved > 0 && <p role="status">{movedText(s.moved, email, FC_WORDS)}</p>}
      {s.moved > 0 && (
        <div className="flex items-start gap-2">
          <input
            id={keepId}
            name="keepCopy"
            type="checkbox"
            checked={keep}
            onChange={(e) => setKeep(e.target.checked)}
            className="mt-1 accent-blue-600"
          />
          <label htmlFor={keepId}>
            {KEEP_A_COPY}
            <span className={`block ${MUTED}`}>{KEEP_A_COPY_NOTE}</span>
          </label>
        </div>
      )}
      {s.prefsRefused > 0 && <p>{prefsNotCarriedText(s.prefsRefused)}</p>}
      {s.failed.length > 0 && (
        <div role="alert">
          <p>{couldNotMoveText(s.failed.length, FC_WORDS)}</p>
          <ul className="list-disc pl-5">
            {s.failed.map((f, i) => <li key={i}>{f.name}: {f.reason}</li>)}
          </ul>
        </div>
      )}
      <div className="flex justify-end">
        <button type="button" onClick={onClose} className={BTN_PRIMARY}>{CLOSE}</button>
      </div>
    </div>
  )
}
