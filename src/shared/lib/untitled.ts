// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * The name shown for a project or milestone that has none. The same word as landing's fallback for
 * an invitation's project name (`sendInvitationEmail.tsx`, `?? "Untitled"`), which the invitation
 * banner shows (claim-wording.ts), and as an import gives a whitespace-only name (v0.54.9).
 */
export const UNTITLED = 'Untitled'

/** Whether `name` is text that holds nothing but whitespace: blank, though not empty. */
export const isWhitespaceOnly = (name: unknown): boolean =>
  typeof name === 'string' && name !== '' && name.trim() === ''
