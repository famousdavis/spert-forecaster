// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

'use client'

import { useState } from 'react'
import {
  DONT_SHOW_AGAIN, GOT_IT, REVIEW, UNSENT_KEPT_ADDENDUM, UNSENT_LOST_ADDENDUM, candidatesText, movedLine,
  signedOutElsewhereNotice, termsSignOutNotice,
} from '@/shared/lib/spert-account'
import { useAuth } from '@/shared/providers/AuthProvider'
import { FC_WORDS } from '../lib/words'
import { useAccountStatus } from '../lib/session-store'
import { useCandidates } from '../lib/candidates'
import { clearMovedLine, readMovedLine } from '../lib/movedLine'

/*
 * The account's notices, for the frame's notices slot in §11.1's order (AppShell places them): 3 and 4 are one
 * component (a page shows at most one sign-out notice), 6 the moved line, 7 the candidates line. Each is the frame's
 * `.sf-notice`, its "Got it" the frame's dismiss button.
 */

/** Notices 3 and 4: the Terms sign-out (§8.2) and the sign-out this page did not start (§8.3), signed out only. */
export function SignOutNotice() {
  const { notice, dismissNotice } = useAuth()
  const status = useAccountStatus()
  if (!notice || status !== 'signedOut') return null
  const text = notice.kind === 'terms' ? termsSignOutNotice(FC_WORDS) : signedOutElsewhereNotice(FC_WORDS)
  return (
    <div className="sf-notice sf-notice--caution" role="status" data-account-notice={notice.kind}>
      <p>
        {text}
        {notice.held && <> {UNSENT_KEPT_ADDENDUM}</>}
        {notice.lost && <> {UNSENT_LOST_ADDENDUM}</>}
      </p>
      <button type="button" onClick={dismissNotice} className="sf-notice-dismiss">{GOT_IT}</button>
    </div>
  )
}

/**
 * Notice 6 (§7.4, P3): signed out, after a move took projects out of this browser and kept no copy. It names no
 * project and no account. It re-reads `spert_acct:movedLine` whenever the status changes (written while signed in, by
 * the result screen's Close, by the per-account phase or by a resumed move; the line shows after the sign-out), and
 * "Got it" removes it.
 */
export function MovedLineNotice() {
  const status = useAccountStatus()
  const [line, setLine] = useState(readMovedLine)
  const [seenStatus, setSeenStatus] = useState(status)
  if (seenStatus !== status) {
    setSeenStatus(status)
    setLine(readMovedLine())
  }
  if (status !== 'signedOut' || !line) return null
  const date = new Date(line.at).toLocaleDateString()
  return (
    <div className="sf-notice sf-notice--info" role="status" data-account-notice="moved">
      <p>{movedLine(line.n, date, FC_WORDS)}</p>
      <button type="button" onClick={() => { clearMovedLine(); setLine(null) }} className="sf-notice-dismiss">{GOT_IT}</button>
    </div>
  )
}

/**
 * Notice 7 (§7.2): signed in, on the collection screen only (the caller decides where), while the per-account phase
 * reports counted candidates. Nothing while the account cannot be reached (§9.4) or before it reports.
 */
export function CandidatesLine({ accountReady }: { accountReady: boolean }) {
  const status = useAccountStatus()
  const candidates = useCandidates()
  if (status !== 'signedIn' || !accountReady || !candidates || candidates.counted === 0) return null
  return (
    <div className="sf-notice sf-notice--info" role="status" data-account-notice="candidates">
      <p>
        {candidatesText(candidates.counted, FC_WORDS)}{' '}
        <button type="button" onClick={candidates.review} className="underline cursor-pointer">{REVIEW}</button>
      </p>
      <button type="button" onClick={candidates.dismiss} className="sf-notice-dismiss">{DONT_SHOW_AGAIN}</button>
    </div>
  )
}
