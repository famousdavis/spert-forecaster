// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

'use client'

import { useEffect, useId, useRef } from 'react'
import type { User } from 'firebase/auth'
import {
  KEEP_AND_SIGN_OUT, REVIEW, SETUP_FAILED, SIGN_OUT, SIGN_OUT_ANYWAY, SIGNING_OUT, STAY_SIGNED_IN,
  UNSENT_LOST_ADDENDUM, UNSENT_PROMPT, accountFullName, accountSavedText, candidatesText, chipFirstName,
  signInErrorMessage, signOutHint,
} from '@/shared/lib/spert-account'
import type { UnsentQuestion } from '@/shared/providers/AuthProvider'
import { FC_WORDS } from '../lib/words'
import type { CandidatesSummary } from '../lib/candidates'
import { Segments } from './Segments'
import { BTN_PRIMARY, BTN_SECONDARY, ERROR, LINK_BUTTON, MUTED, TEXT } from './styles'

const BRAND = '#0070f3'

function IdentityCard({ user }: { user: User }) {
  return (
    <div className="flex items-center gap-3 rounded-lg bg-gray-50 dark:bg-gray-900 p-3">
      <span
        className="flex w-9 h-9 shrink-0 items-center justify-center rounded-full text-white text-sm font-medium"
        style={{ backgroundColor: BRAND }}
        aria-hidden="true"
      >
        {(chipFirstName(user.displayName, user.email).charAt(0) || '?').toUpperCase()}
      </span>
      <div className="min-w-0">
        <p className="text-sm font-medium text-spert-text dark:text-gray-100 truncate">
          {accountFullName(user.displayName, user.email)}
        </p>
        <p className={`${MUTED} truncate`}>{user.email}</p>
      </div>
    </div>
  )
}

/**
 * I9's question (§8.1), in place of "Sign out" while it is open: "Stay signed in" is the default (focused, and what
 * Escape or closing the dialog chooses); "Keep them in this browser and sign out" only when something can be held; the
 * lost-changes line when something cannot.
 */
function UnsentChoices({ question, busy, onChoose }: {
  question: UnsentQuestion
  busy: boolean
  onChoose: (c: 'stay' | 'keep' | 'anyway') => void
}) {
  const stayRef = useRef<HTMLButtonElement>(null)
  const promptId = useId()
  useEffect(() => { stayRef.current?.focus() }, [])
  return (
    <div role="group" aria-labelledby={promptId} className="space-y-2">
      <p id={promptId} role="alert" className={`${TEXT} font-medium`}>{UNSENT_PROMPT}</p>
      {question.lost && <p className={TEXT}>{UNSENT_LOST_ADDENDUM}</p>}
      <div className="flex flex-col gap-2">
        <button ref={stayRef} type="button" onClick={() => onChoose('stay')} disabled={busy} className={BTN_PRIMARY}>{STAY_SIGNED_IN}</button>
        {question.canKeep && (
          <button type="button" onClick={() => onChoose('keep')} disabled={busy} className={BTN_SECONDARY}>{KEEP_AND_SIGN_OUT}</button>
        )}
        <button type="button" onClick={() => onChoose('anyway')} disabled={busy} className={BTN_SECONDARY}>{SIGN_OUT_ANYWAY}</button>
      </div>
    </div>
  )
}

interface AccountSignedInProps {
  user: User
  candidates: CandidatesSummary | null
  setupFailed: boolean
  signingOut: boolean
  unsent: UnsentQuestion | null
  onSignOut: () => void
  onChoose: (c: 'stay' | 'keep' | 'anyway') => void
}

/**
 * The Account dialog's signed-in view (ACCOUNT-CONTRACT §5): the identity card; "Your projects are saved to your
 * account."; the candidates line when the per-account phase reports any (counted: the count and "Review…"; only
 * uncounted: "Review…" alone; none: nothing); the acceptance-record failure (§6.3, `spert/setup-failed`); "Sign out"
 * ("Signing out…" while working) and the hint under it.
 */
export function AccountSignedIn(p: AccountSignedInProps) {
  const listed = p.candidates ? Math.max(p.candidates.listed, p.candidates.counted) : 0
  return (
    <>
      <IdentityCard user={p.user} />
      <p className={TEXT}>{accountSavedText(FC_WORDS)}</p>
      {p.candidates && listed > 0 && (
        <p className={TEXT} data-account-line="candidates">
          {p.candidates.counted > 0 && <>{candidatesText(p.candidates.counted, FC_WORDS)} </>}
          <button type="button" onClick={p.candidates.review} className={LINK_BUTTON}>{REVIEW}</button>
        </p>
      )}
      {p.setupFailed && (
        <p role="alert" className={ERROR}>
          <Segments value={signInErrorMessage(SETUP_FAILED, 'google', FC_WORDS) ?? []} />
        </p>
      )}
      {p.unsent ? (
        <UnsentChoices question={p.unsent} busy={p.signingOut} onChoose={p.onChoose} />
      ) : (
        <div className="space-y-2">
          <button type="button" onClick={p.onSignOut} disabled={p.signingOut} className={BTN_SECONDARY}>
            {p.signingOut ? SIGNING_OUT : SIGN_OUT}
          </button>
          <p className={MUTED}><Segments value={signOutHint(FC_WORDS)} /></p>
        </div>
      )}
    </>
  )
}
