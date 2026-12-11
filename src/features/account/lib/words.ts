// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import type { AppWords } from '@/shared/lib/spert-account'

/** Forecaster's words for the suite account module (ACCOUNT-CONTRACT §13). Every string a user sees comes from it. */
export const FC_WORDS: AppWords = {
  title: 'SPERT® Forecaster',
  noun: 'project',
  nouns: 'projects',
  Nouns: 'Projects',
  dataPhrase: 'project planning data',
}

/**
 * W-2 (D24, approved by William 2026-12-10): Forecaster's own line for P7 on the move's result screen, when the
 * account's 1,000-entry cap refused the tile colour and archive of moved projects. The number is formatted as the
 * module formats counts.
 */
export const prefsNotCarriedText = (n: number): string =>
  `The color and archive of ${n} ${n === 1 ? 'project' : 'projects'} didn't come along: your account has reached its limit of 1,000.`

/** W-3 (D24, approved by William 2026-12-10): a kept legacy row with evidence of newer work than the account's. */
export const HAS_CHANGES_NOT_IN_ACCOUNT = 'Has changes that aren\'t in your account'
