// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { LEGACY_DECIDE_KEY, LEGACY_MODE_KEY, awaitsLegacyDecision, lsGet, lsRemove, lsSet, lsSetJSON } from './keys'
import { labelStoreFor, moveInChunks } from './chunkedMove'
import {
  PER_DEVICE_SETTINGS,
  PROJECT_STORE_KEY,
  SETTINGS_STORE_KEY,
  emptyBrowserStore,
  moveAsideForAccount,
  notifyBrowserSettingsHeld,
} from './persistTarget'

/**
 * The decision about a cloud-mode store left by v0.55.1 or earlier (ACCT26 D24 W-Q0; F1, F2, F5; FX3). The boot
 * phase left `spert-data` and `spert-settings` in place, unshown and unwritten (`legacyDecide`).
 *
 * - **`cloudAccountId` names an account:** the store is that account's cache (contract §3.3: W-Q0 covers an EMPTY
 *   `cloudAccountId` only; I2, I8). It is held for that account whatever auth reports, as the router holds a local-mode
 *   store with a label (`persistTarget.ts` `browserStoreUsable`): never shown signed out, never this browser's own, and
 *   identified against that account when it signs in (W-Q1, `legacy.ts`). Its settings go with it (W-Q2's fill reads
 *   them there).
 * - **`cloudAccountId` empty, no user reported:** no session lives in this browser, so the store is what every release
 *   since it was written has shown signed out and editable (Omar's mode stuck at `cloud` before v0.24.2; Ivy's
 *   invitation switch since v0.26.0). It stays where it is as this browser's own, settings included.
 * - **`cloudAccountId` empty, user X reported:** the store is an account's view, X's: held for X.
 *
 * Held means: moved aside for that account (`origin: 'boot'`), read back, then the browser store is rewritten empty
 * (keeping `_originRef`) and the browser settings keep only their per-device fields. Whatever happens next (a Terms
 * sign-out, "Continue without signing in"), it waits for its account and never becomes the browser's (F1). The record
 * carries `live`: auth's FIRST report in this page named the owner (FX18). The caller passes that first report when it
 * decides at a later one (a retry); W-Q2 fills Export Attribution only from a `live` record (`legacy.ts`).
 *
 * If storage refuses the copy (FX14, design D): an unlabelled store is first labelled for its owner, so a reload whose
 * first report is null still holds it for that account; then it is moved into the account's records one project at a
 * time (`chunkedMove.ts`), and decided as after a copy. If storage refuses even that (no room for the label, or for one
 * project), what has moved stays moved, the rest stays unshown and unwritten, and the next report decides again.
 *
 * The mode key is written `local` only after the decision (F2, L2-03), for a rollback to v0.55.1 (Rev-ACCT-FC-L-08).
 */

export type Decision = 'none' | 'browser' | 'held' | 'retry'

interface Env { state?: Record<string, unknown>; version?: number }

function parse(raw: string | null): Env | null {
  if (raw === null) return null
  try {
    const v = JSON.parse(raw) as Env | null
    return v !== null && typeof v === 'object' ? v : null
  } catch {
    return null
  }
}

const text = (v: unknown): string => (typeof v === 'string' ? v : '')

interface Found { dataRaw: string | null; data: Env | null; settingsRaw: string | null; settings: Env | null; cloudAccountId: string; originRef: string }

function finish(result: Decision): Decision {
  lsRemove(LEGACY_DECIDE_KEY)
  lsSet(LEGACY_MODE_KEY, 'local')
  // The settings stay held until the store reads the decided record again (FX17); the signal lets a reader re-check.
  notifyBrowserSettingsHeld()
  return result
}

/** FX14: the copy was refused. Label an unlabelled store for its owner, then move it one project at a time. */
function moveRefusedCopy(f: Found, uid: string, now: number, live: boolean): boolean {
  if (f.dataRaw === null || (f.cloudAccountId === '' && !labelStoreFor(uid))) return false
  return moveInChunks(uid, 'boot', now, live, f.settingsRaw ?? undefined)
}

/** The store is account `uid`'s view, held for that account; the browser's own starts empty. */
function holdForItsAccount(f: Found, uid: string, now: number, live: boolean): Decision {
  const raw = f.dataRaw ?? JSON.stringify(emptyBrowserStore(f.originRef))
  if (!moveAsideForAccount(uid, raw, 'boot', now, f.settingsRaw ?? undefined, live) && !moveRefusedCopy(f, uid, now, live)) return 'retry'
  if (!lsSetJSON(PROJECT_STORE_KEY, emptyBrowserStore(f.originRef))) return 'retry'
  if (f.settings) {
    const perDevice: Record<string, unknown> = {}
    for (const k of PER_DEVICE_SETTINGS) if (f.settings.state && k in f.settings.state) perDevice[k] = f.settings.state[k]
    lsSetJSON(SETTINGS_STORE_KEY, { ...f.settings, state: perDevice })
  }
  return finish('held')
}

export function decideLegacyStore(report: { uid: string } | null, now = Date.now(), first: { uid: string } | null = report): Decision {
  if (!awaitsLegacyDecision()) return 'none'
  const dataRaw = lsGet(PROJECT_STORE_KEY)
  const data = parse(dataRaw)
  const settingsRaw = lsGet(SETTINGS_STORE_KEY)
  const found: Found = {
    dataRaw, data, settingsRaw, settings: parse(settingsRaw),
    cloudAccountId: text(data?.state?.cloudAccountId), originRef: text(data?.state?._originRef),
  }
  // FX3: a labelled store is its account's, whatever auth reports; only an unlabelled one waits for the report.
  const owner = found.cloudAccountId !== '' ? found.cloudAccountId : report?.uid ?? null
  return owner === null ? finish('browser') : holdForItsAccount(found, owner, now, first !== null && first.uid === owner)
}
