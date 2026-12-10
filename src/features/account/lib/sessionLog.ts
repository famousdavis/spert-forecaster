// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { useProjectStore } from '@/shared/state/project-store'
import type { ChangeLogEntry } from '@/shared/state/storage'
import { changelogKey, lsJSON, lsSetJSON } from './keys'
import { PROJECT_STORE_KEY } from './persistTarget'
import { signedInUid } from './session-store'
import { sessionGeneration } from './sessionEnd'

/**
 * The signed-in session's export pipeline diagnostics (D24 W-Q3, F9; BUILD-SPEC §1, §7): a per-device browser record
 * for that account, `spert_acct:changelog:{uid}`.
 *
 * - It starts EMPTY. Nothing seeds it: not the account's documents, not their `updatedAt` (F9), not this browser's
 *   own dataset record.
 * - While signed in, the project store's `_changeLog` IS the session's record: the store appends to it exactly as it
 *   always has, and saved project documents carry it as they always have. Each change is copied here, so a reload
 *   inside the session continues the same record.
 * - It is removed at every sign-out and at a load that settles signed out (§9.3; `sessionSteps.ts`). Both are named
 *   in T2's and T3's exclusion lists.
 * - Signed out, the store's `_changeLog` is this browser's own dataset record (`spert-data`), which signed-in activity
 *   never touches (I4): the store persists nowhere while signed in.
 *
 * The workspace reconciliation token (`_originRef`) stays this browser's in both states: a session that starts in a
 * page that has not read `spert-data` (a restore) takes it from there.
 */

let active: { uid: string; gen: number } | null = null

/** `spert-data`'s token, raw (an envelope awaiting its decision included: the token is this browser's either way). */
function browserOriginRef(): string {
  const env = lsJSON<{ state?: { _originRef?: unknown } }>(PROJECT_STORE_KEY)
  const o = env?.state?._originRef
  return typeof o === 'string' ? o : ''
}

/** The session for `uid` settles signed in: its record is read (or starts empty), and the store holds it. */
export function beginSessionLog(uid: string): void {
  active = { uid, gen: sessionGeneration() }
  const stored = lsJSON<unknown>(changelogKey(uid))
  const log = Array.isArray(stored) ? (stored as ChangeLogEntry[]) : []
  const origin = browserOriginRef()
  useProjectStore.setState({ _changeLog: log, ...(origin ? { _originRef: origin } : {}) })
}

// Each change to the store's record, while this session lives, is copied to its browser record. A session that has
// ended (the shared steps end it first) writes nothing more, so the removal at sign-out is final.
useProjectStore.subscribe((state, prev) => {
  if (state._changeLog === prev._changeLog || active === null) return
  if (active.gen !== sessionGeneration() || signedInUid() !== active.uid) return
  lsSetJSON(changelogKey(active.uid), state._changeLog)
})
