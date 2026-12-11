// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { create } from 'zustand'

/**
 * What the per-account phase (§7.1, §7.2) tells the UI about this browser's upload candidates for the signed-in
 * account: the Account dialog's line (§5) and the collection screen's line (§11.1 row 7) read it.
 *
 * - `counted`: the candidates the line may count ("This browser has ‹N› … that aren't in your account."): only what
 *   is certain (§7.1);
 * - `listed`: every candidate the review would list, counted or not ("May already be in your account", dismissed);
 *   with `counted === 0 && listed > 0` the dialog shows "Review…" alone, and the collection line shows nothing;
 * - `review()`: opens the upload dialog;
 * - `dismiss()`: "Don't show again for these", for the counted ones the line names.
 *
 * The per-account phase fills it, and each later re-listing refreshes it (`useUploadOffer`'s `publish`). It is `null`
 * while signed out, before the phase has run for this account, after a change of person, and when nothing is offered:
 * with null, the dialog and the collection screen show no candidates line at all.
 */
export interface CandidatesSummary {
  counted: number
  listed: number
  review: () => void
  dismiss: () => void
}

interface CandidatesState {
  summary: CandidatesSummary | null
}

export const useCandidatesStore = create<CandidatesState>()(() => ({ summary: null }))

/** The per-account phase's one writer. Null clears the line (signed out, a new account, nothing to offer). */
export function setCandidates(summary: CandidatesSummary | null): void {
  useCandidatesStore.setState({ summary })
}

export function useCandidates(): CandidatesSummary | null {
  return useCandidatesStore((s) => s.summary)
}
