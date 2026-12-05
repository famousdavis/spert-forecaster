// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import type { InviteClaimSettledDetail } from '@/shared/firebase/types'
import { UNTITLED } from '@/shared/lib/untitled'

/**
 * What the InvitationBanner says about a claim (v0.54.4, WI-3). Every sentence
 * is built from the claim callable's answer and nothing else: rows, no rows,
 * a rejection code, or no answer at all. None reads the invitation document.
 *
 * The claim codes are mapped here, in their own function, and never through
 * `mapInvitationError` (WI-3 plan, W6): that function serves the owner's
 * send / resend / revoke flows, and a code it does not know falls back to
 * "send" wording, which a claim must never show.
 */

/** The claim callable's id for this app (its `claimed[].appId`). Not `TOS_APP_ID` ('spert-forecaster'). */
export const THIS_APP_ID = 'spertforecaster'

/**
 * Copied from `APP_NAMES_BY_APP_ID` in
 * `spert-landing-page/functions/src/invitationMailer.tsx` at `da59618`, so the
 * banner names each app as the invitation email does. An id the map does not
 * know is shown raw (WI-3 ruling R5); that cannot happen while the server's
 * `SUPPORTED_APP_IDS` holds exactly these keys.
 */
export const APP_NAMES_BY_APP_ID: Readonly<Partial<Record<string, string>>> = {
  spertahp: 'SPERT AHP',
  spertcfd: 'SPERT CFD',
  ganttapp: 'GanttApp',
  spertforecaster: 'SPERT Forecaster',
  spertstorymap: 'SPERT Story Map',
  spertscheduler: 'SPERT Scheduler',
  myscrumbudget: 'MyScrumBudget',
}

export function appDisplayName(appId: string): string {
  return APP_NAMES_BY_APP_ID[appId] ?? appId
}

/**
 * A claimed project's name as the banner shows it (v0.54.5, WI-3 ruling R9). Landing copies the project's name into
 * the invitation as it is, and its `?? "Untitled"` catches only a missing one, so an empty or whitespace-only name
 * reaches `claimed[]`. A blank name (`trim() === ''`) shows as "Untitled", like a missing one.
 */
export function displayModelName(name: string | null | undefined): string {
  return typeof name === 'string' && name.trim() !== '' ? name : UNTITLED
}

/** "A" · "A and B" · "A, B and C". */
export function listNames(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? ''
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

/** Outcome 2: rows were claimed, none of them for this app. `apps` are display names, de-duplicated. */
export function claimedElsewhereMessage(apps: readonly string[]): string {
  const where = listNames(apps)
  const open = apps.length > 1 ? 'Open those apps to see them.' : `Open ${where} to see it.`
  return `Your invitation was accepted in ${where}, not in ${appDisplayName(THIS_APP_ID)}. ${open}`
}

/** Outcome 5: the 30-second timer fired with no answer. Also the wording for any code not mapped below. */
export const CLAIM_TIMEOUT_MESSAGE =
  "We couldn't confirm your invitation. Check your connection, then open the link from your invitation email to try again."

/**
 * Outcome 3: the server answered with no rows (wording R15, v0.54.9). No rows also answers an
 * invitation this account has already accepted — the landing link opened a second time — so the
 * sentence says that first.
 */
export function claimNoneMessage(email: string | null): string {
  const who = email ? email : 'the account you signed in with'
  return `No pending invitation was found for ${who}. If you have already accepted it, you should already have access. Otherwise, check that this is the address the invitation was sent to, or ask the person who invited you to send a new one.`
}

const TEMPORARY_MESSAGE =
  'A temporary problem stopped the invitation from being accepted. Open the link from your invitation email to try again — the invitation is still pending.'

const CLAIM_ERROR_MESSAGES: Readonly<Partial<Record<string, string>>> = {
  'functions/failed-precondition':
    "Invitations can't be accepted with this sign-in method because its email address isn't verified. Sign in with Google or Microsoft instead.",
  'functions/unauthenticated':
    'Your session expired before the invitation could be accepted. Sign in again, then open the link from your invitation email.',
  'functions/unavailable': TEMPORARY_MESSAGE,
  'functions/internal': TEMPORARY_MESSAGE,
  'functions/deadline-exceeded': TEMPORARY_MESSAGE,
}

/** Outcome 4: the claim was refused. By code only; an unmapped code gets the timeout wording, never the server's message. */
export function claimErrorMessage(code: string): string {
  return CLAIM_ERROR_MESSAGES[code] ?? CLAIM_TIMEOUT_MESSAGE
}

/** The `failed` state's sentence. `null` means the timer fired before any answer. */
export function describeClaimFailure(settled: InviteClaimSettledDetail | null): string {
  if (settled === null) return CLAIM_TIMEOUT_MESSAGE
  if (settled.outcome === 'none') return claimNoneMessage(settled.email)
  return claimErrorMessage(settled.code)
}
