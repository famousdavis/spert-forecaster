// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * The invitation token an emailed link leaves in this tab (ACCOUNT-CONTRACT §10). It must match `SESSION_KEY` in
 * `@/features/auth/lib/inviteCapture` (the canonical copy); duplicated because importing that module runs its
 * module-load URL capture. The account clears it at a sign-out by choice and at a change of person, and only there;
 * "Continue without signing in" and every other sign-out keep it.
 */
export const INVITE_TOKEN_KEY = 'spert_invite_token'

export function hasInviteToken(): boolean {
  try {
    return sessionStorage.getItem(INVITE_TOKEN_KEY) !== null
  } catch {
    return false
  }
}

/** Whether a token was present when the last sign-in settled (R5: D10 is neither opened nor consumed then). */
let tokenAtSettle = false

export function noteInviteTokenAtSettle(): void {
  tokenAtSettle = hasInviteToken()
}

export function inviteTokenAtSettle(): boolean {
  return tokenAtSettle || hasInviteToken()
}

export function clearInviteToken(): void {
  try {
    sessionStorage.removeItem(INVITE_TOKEN_KEY)
  } catch {
    // sessionStorage unavailable: nothing to clear.
  }
}
