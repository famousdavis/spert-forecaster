// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

'use client'

import { useCallback, useId, useRef, useState } from 'react'
import {
  CLOSE, MAY_ALREADY_BE_IN_ACCOUNT, MOVING, NOT_NOW, SAVED_WHILE_SIGNED_IN, SELECT_ALL, createdOn, firstVisitText,
  fromSharedItem, lastEdited, moveButton, unsentChangesTo, uploadText, uploadTitle,
} from '@/shared/lib/spert-account'
import { useAuth } from '@/shared/providers/AuthProvider'
import { modalSurfaceProps } from '@/shared/lib/modal-surface'
import { useDialogFocus } from '@/shared/hooks/useDialogFocus'
import { useScrollLock } from '@/shared/hooks/useScrollLock'
import { normalizeUpdatedAt } from '@/shared/firebase/updated-at'
import { FC_WORDS, HAS_CHANGES_NOT_IN_ACCOUNT } from '../lib/words'
import type { Candidate } from '../lib/perAccount'
import { closeResult, moveItems, type MoveResult } from '../lib/upload'
import { useAccountDialogKeys } from '../hooks/useAccountDialogKeys'
import { useUploadOffer } from '../hooks/useUploadOffer'
import { Segments } from './Segments'
import { UploadResult } from './UploadResult'
import { BACKDROP, BTN_PRIMARY, BTN_SECONDARY, CLOSE_X, MUTED, OVERLAY, TEXT, TITLE } from './styles'

type Step = 'choose' | 'moving' | 'result'

/** "Last edited ‹date, time›", or "Created ‹date›" where no edit time is kept (§7.3). */
export function whenText(c: Candidate): string {
  const edited = c.src === 'unsent' ? c.heldAt : Date.parse(normalizeUpdatedAt(c.project.updatedAt) ?? '')
  if (edited !== undefined && Number.isFinite(edited)) return lastEdited(new Date(edited).toLocaleString())
  const created = Date.parse(c.project.createdAt)
  return Number.isFinite(created) ? createdOn(new Date(created).toLocaleDateString()) : ''
}

/** The row's labels, each only where it is true. */
export function markers(c: Candidate): string[] {
  const out: string[] = []
  if (c.mayAlready) out.push(MAY_ALREADY_BE_IN_ACCOUNT)
  if (c.src === 'legacy') out.push(c.label === 'differs' ? HAS_CHANGES_NOT_IN_ACCOUNT : SAVED_WHILE_SIGNED_IN)
  if (c.src === 'unsent' && c.shared) out.push(fromSharedItem(FC_WORDS))
  return out
}

function Row({ c, id, checked, disabled, onToggle }: { c: Candidate; id: string; checked: boolean; disabled: boolean; onToggle: () => void }) {
  const details = [whenText(c), ...markers(c)].filter(Boolean)
  return (
    <li className="flex items-start gap-2 py-1">
      <input id={id} name="moveProject" type="checkbox" checked={checked} onChange={onToggle} disabled={disabled} className="mt-1 accent-blue-600" />
      <label htmlFor={id} className={TEXT}>
        <span className="font-medium">{c.src === 'unsent' ? unsentChangesTo(c.name) : c.name}</span>
        {details.length > 0 && <span className={`block ${MUTED}`}>{details.join(' · ')}</span>}
      </label>
    </li>
  )
}

/**
 * Moving this browser's projects into the account (ACCOUNT-CONTRACT §7.3, §7.4; D6, D9). Nothing is ticked at first.
 * Each ticked row becomes a NEW project in the account (`lib/upload.ts`); its browser copy leaves only at the result
 * screen's Close, and only if it still matches (R1), unless "Keep a copy in this browser" is ticked. A listing raised
 * meanwhile (the move's own snapshot) decides nothing for it (FX2); if the page is gone, or its session ends, before
 * Close, the account's next per-account phase removes the copy on a match. It cannot be closed while the move runs.
 * Its state starts afresh at every opening and for every person (keyed).
 */
export function UploadOffer() {
  const { offer, candidates, closeOffer, relist, uid } = useUploadOffer()
  const { user } = useAuth()
  if (!offer.open || !uid || !user) return null
  return (
    <OpenUploadDialog
      key={`${offer.opening}:${uid}`}
      uid={uid}
      email={user.email ?? ''}
      d10={offer.d10}
      candidates={candidates}
      onDone={async () => {
        await relist(uid)
        closeOffer()
      }}
    />
  )
}

export function OpenUploadDialog({ uid, email, d10, candidates, onDone }: {
  uid: string; email: string; d10: boolean; candidates: readonly Candidate[]; onDone: () => Promise<void>
}) {
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set())
  const [step, setStep] = useState<Step>('choose')
  const [results, setResults] = useState<MoveResult[]>([])
  const [keep, setKeep] = useState(false)
  const dialogRef = useRef<HTMLDivElement>(null)
  const titleRef = useRef<HTMLHeadingElement>(null)
  const titleId = useId()
  const selectAllId = useId()

  const close = useCallback(async () => {
    if (step === 'moving') return
    if (step === 'result') await closeResult(uid, results, keep)
    await onDone()
  }, [step, uid, results, keep, onDone])

  useDialogFocus(true, () => titleRef.current)
  useScrollLock(true)
  useAccountDialogKeys(dialogRef, titleRef, true, () => void close(), step === 'moving', step)

  const toggle = (key: string) => setTicked((prev) => {
    const next = new Set(prev)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    return next
  })

  const move = async () => {
    setStep('moving')
    const chosen = candidates.filter((c) => ticked.has(c.key)).map((c) => ({ src: c.src, id: c.id }))
    setResults(await moveItems(uid, chosen))
    setStep('result')
  }

  return (
    <div {...modalSurfaceProps} className={OVERLAY} role="presentation">
      <div className={BACKDROP} onClick={() => void close()} aria-hidden="true" />
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby={titleId} data-sf="upload" className={`${PANEL_WIDE}`}>
        <div className="flex items-start justify-between gap-4">
          <h2 id={titleId} ref={titleRef} tabIndex={-1} className={TITLE}>{uploadTitle(FC_WORDS)}</h2>
          {step !== 'moving' && <button type="button" onClick={() => void close()} aria-label={CLOSE} className={CLOSE_X}>×</button>}
        </div>
        {step === 'result' ? (
          <UploadResult results={results} email={email} keep={keep} setKeep={setKeep} onClose={() => void close()} />
        ) : (
          <>
            {d10 && <p className={TEXT}><Segments value={firstVisitText(FC_WORDS)} /></p>}
            <p className={TEXT}>{uploadText(email, FC_WORDS, false)}</p>
            <div className="flex items-center gap-2">
              <input
                id={selectAllId}
                name="selectAll"
                type="checkbox"
                checked={candidates.length > 0 && ticked.size === candidates.length}
                onChange={(e) => setTicked(e.target.checked ? new Set(candidates.map((c) => c.key)) : new Set())}
                disabled={step !== 'choose' || candidates.length === 0}
                className="accent-blue-600"
              />
              <label htmlFor={selectAllId} className={TEXT}>{SELECT_ALL}</label>
            </div>
            <ul className="max-h-72 overflow-y-auto">
              {candidates.map((c) => (
                <Row key={c.key} c={c} id={`${titleId}-${c.key}`} checked={ticked.has(c.key)} disabled={step !== 'choose'} onToggle={() => toggle(c.key)} />
              ))}
            </ul>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => void close()} disabled={step === 'moving'} className={BTN_SECONDARY}>{NOT_NOW}</button>
              <button type="button" onClick={() => void move()} disabled={step !== 'choose' || ticked.size === 0} className={BTN_PRIMARY}>
                {step === 'moving' ? MOVING : moveButton(ticked.size, FC_WORDS)}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

const PANEL_WIDE = 'relative z-10 w-full max-w-lg rounded-lg bg-white dark:bg-gray-800 p-6 shadow-xl mx-4 space-y-4'
