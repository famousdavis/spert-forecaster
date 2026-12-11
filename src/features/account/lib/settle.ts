// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { attributionFill } from './accountSettings'
import { consumeLegacySettings, heldAttribution } from './legacy'
import { withSessionLock } from './lock'
import { listCandidates, runPerAccountPhase, type PhaseInput, type PhaseResult } from './perAccount'
import { SESSION_ENDED, currentSessionEnd } from './sessionEnd'
import { readSettingsFromServer, retryPendingMoves, writeSettingsMasked, type MoveResult } from './upload'
import { latestAccountRows } from './accountRows'

/**
 * What runs once per signed-in settle, after the account's first load succeeded (ACCT26 BUILD-SPEC §5, §7; Step 1
 * §3.3): W-Q2's fill, the per-account phase, then P1's retry of this account's `pending` moves (outside the phase's
 * lock). The retry resolves each resumed move itself, with no result screen (D21: the browser copy goes on a
 * fingerprint match); a retry that moved something is followed by a new listing, which resolves nothing (FX2).
 */

/**
 * W-Q2 (C2-09): an EMPTY account Export Attribution is filled, each field alone, from this person's own old
 * cloud-mode store (`origin: 'boot'` legacy records' `settingsRaw`, only those with `live: true`: this account's
 * session was live at the decision, FX18), after a fresh server read; never replaced. Then the records keep only their
 * held rows' colours and archives: an attribution that filled nothing is removed there. A read or write that cannot finish (offline, the session
 * ended) consumes nothing: the next settle tries again.
 */
export async function fillHeldAttribution(uid: string): Promise<'done' | 'retry'> {
  const end = currentSessionEnd()
  try {
    const outcome = await withSessionLock(uid, async () => {
      const held = heldAttribution(uid)
      if (held.exportName !== '' || held.exportId !== '') {
        const fresh = await readSettingsFromServer(end, uid)
        if (fresh === SESSION_ENDED) return SESSION_ENDED
        if ((await writeSettingsMasked(uid, attributionFill(fresh, held), end)) === SESSION_ENDED) return SESSION_ENDED
      }
      consumeLegacySettings(uid)
      return 'done' as const
    })
    return outcome === SESSION_ENDED ? 'retry' : 'done'
  } catch (e) {
    console.warn('[spert-account] the held attribution could not be filled yet:', (e as { code?: string })?.code ?? 'unknown')
    return 'retry'
  }
}

export async function settleAccount(input: PhaseInput): Promise<{ result: PhaseResult; retried: MoveResult[] }> {
  await fillHeldAttribution(input.uid)
  const first = await runPerAccountPhase(input)
  const retried = await retryPendingMoves(input.uid)
  if (retried.length === 0) return { result: first, retried }
  const again = await listCandidates(input.uid, latestAccountRows(input.uid) ?? input.rows)
  return { result: { ...again, openOffer: first.openOffer }, retried }
}
