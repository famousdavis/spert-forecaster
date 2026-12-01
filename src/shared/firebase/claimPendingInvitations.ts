// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import type { User } from 'firebase/auth'
import { INVITATIONS_ENABLED } from '@/lib/feature-flags'
import { functionsInstance } from './config'
import { callClaimPendingInvitations } from './callables'
import {
  INVITE_CLAIM_SETTLED_EVENT,
  type ClaimPendingInvitationsResult,
  type InviteClaimSettledDetail,
  type SpertModelsChangedDetail,
} from './types'

/**
 * The ONE rejection code logged at debug rather than error, and it must stay
 * exactly one. The claim function throws it for a caller whose email is
 * unverified AND whose sign-in provider is not allowlisted; since landing
 * v2.5.34 Microsoft is allowlisted, so in Forecaster it reaches only a Google
 * account that Firebase reports unverified. Widening this to any other code
 * silences the failure channel this module exists to open.
 */
export const CLAIM_DOWNGRADED_CODE = 'functions/failed-precondition'

function dispatch<T>(name: string, detail: T): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent<T>(name, { detail }))
}

function settleAnswer(claimed: ClaimPendingInvitationsResult['claimed'], email: string | null): void {
  if (claimed.length === 0) {
    // No pending row for this address, or every row was expired, pointed at a
    // deleted project, or failed its own transaction: the server answers `[]`
    // for all of them, and when the token carries no email at all.
    dispatch<InviteClaimSettledDetail>(INVITE_CLAIM_SETTLED_EVENT, { outcome: 'none', email })
    return
  }
  // Unchanged since the claim was added: every app's rows, unfiltered.
  dispatch<SpertModelsChangedDetail>('spert:models-changed', { claimed })
}

function settleRejection(err: unknown): void {
  const code = (err as { code?: string } | null)?.code ?? 'unknown'
  if (code === CLAIM_DOWNGRADED_CODE) {
    console.debug('claimPendingInvitations refused:', code)
  } else {
    console.error('claimPendingInvitations failed:', code)
  }
  dispatch<InviteClaimSettledDetail>(INVITE_CLAIM_SETTLED_EVENT, { outcome: 'error', code })
}

/**
 * Ask the claimPendingInvitations callable to accept every pending invitation
 * for the signed-in address, and report its answer through exactly one window
 * event:
 *
 *   `spert:models-changed`        — one or more rows (detail `{ claimed }`,
 *                                   every app's rows, unfiltered)
 *   `spert:invite-claim-settled`  — no rows (`{ outcome: 'none', email }`) or a
 *                                   rejection (`{ outcome: 'error', code }`)
 *
 * The InvitationBanner turns either into the outcome the user sees. Fire and
 * forget: called from AuthProvider's `onAuthStateChanged` handling, never
 * awaited.
 *
 * Guards: the `INVITATIONS_ENABLED` kill switch, and an uninitialised
 * Functions instance. Nothing else.
 *
 * ⚠️ v0.54.4 (WI-3): the `emailVerified` guard is DELETED. It read
 * `if (!firebaseUser.emailVerified) return` and blamed "Microsoft personal
 * accounts". But Firebase marks EVERY `microsoft.com` sign-in
 * `emailVerified: false`, work and school accounts included, so the guard
 * stopped every Microsoft user from ever asking the server, which has
 * accepted Microsoft since landing v2.5.34. The server's `email_verified`
 * gate is the policy; the client does not decide. Do not re-add a provider or
 * verified check here. (MyScrumBudget fixed the same line in v0.38.1.)
 *
 * Never reads the invitation document: as the invitee, that read hits
 * `email_verified == true` in the rules and would re-break the same users.
 *
 * `.then(onAnswer, onRejection)` rather than `.then().catch()`, so an error
 * thrown while dispatching the answer can never dispatch a second event.
 */
export function claimPendingInvitationsAndNotify(firebaseUser: User): void {
  if (!INVITATIONS_ENABLED) return
  if (!functionsInstance) return
  void callClaimPendingInvitations().then(
    (res) => settleAnswer(res?.claimed ?? [], firebaseUser.email ?? null),
    settleRejection
  )
}
