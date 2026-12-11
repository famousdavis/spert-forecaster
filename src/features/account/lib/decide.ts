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
 * Held means, in this order (FX22), each step written before the next starts:
 *
 * 1. An unlabelled store is labelled for its owner (only `cloudAccountId` changes), so from here on a reload whose first
 *    report is null still holds it for that account (contract §3.3), never this browser's own.
 * 2. The store, with the browser settings, is moved aside for that account (`origin: 'boot'`) and read back; if storage
 *    refuses the copy, one project at a time (`chunkedMove.ts`, FX14), its last write the settings with the store's
 *    other fields (`finishMove`).
 * 3. The browser settings keep only their per-device fields.
 * 4. Only then is the browser store rewritten empty (keeping `_originRef`): the step after which `spert-data` reads as
 *    unlabelled, so the account's settings have already left `spert-settings`.
 * 5. `legacyDecide` is removed and the mode key written `local` (`finish`).
 *
 * A stop between any two writes leaves either a labelled store (held again at the next report, whatever it is) or an
 * empty one with the settings already per-device: the account's settings never become the browser's. A decision run
 * again after a stop at step 3 finds the settings per-device; settings with no account-held field are not recorded
 * (`accountSettingsRaw`), and a record of the same store bytes then covers it (`moveAsideForAccount`), so the record
 * written at step 2, with the account's settings, stays the latest copy of its rows.
 *
 * Whatever happens next (a Terms sign-out, "Continue without signing in"), the store waits for its account and never
 * becomes the browser's (F1). The record carries `live`: auth's FIRST report in this page named the owner (FX18). The
 * caller passes that first report when it decides at a later one (a retry); W-Q2 fills Export Attribution only from a
 * `live` record (`legacy.ts`).
 *
 * If storage refuses even the move one project at a time, or the label (no room for it, or for one project), what has
 * moved stays moved, the rest stays unshown and unwritten, and the next report decides again.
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

/** FX14: the copy was refused. The store, labelled by now (step 1), is moved one project at a time. */
function moveRefusedCopy(f: Found, uid: string, now: number, live: boolean): boolean {
  if (f.dataRaw === null) return false
  return moveInChunks(uid, 'boot', now, live, f.settingsRaw ?? undefined)
}

/**
 * Step 1 applies: `spert-data` is a store envelope with no label (`labelStoreFor`'s own condition). A labelled store
 * needs none; any other (absent, not JSON, or a label that is not a string) is recorded as it is, as before FX22.
 */
function labelable(f: Found): boolean {
  const state = f.data?.state
  return typeof state === 'object' && state !== null && !Array.isArray(state) && (state.cloudAccountId === undefined || state.cloudAccountId === '')
}

/** Step 3: the browser settings keep only their per-device fields. False when storage refused the write. */
function keepPerDeviceSettings(f: Found): boolean {
  if (!f.settings) return true
  const perDevice: Record<string, unknown> = {}
  for (const k of PER_DEVICE_SETTINGS) if (f.settings.state && k in f.settings.state) perDevice[k] = f.settings.state[k]
  return lsSetJSON(SETTINGS_STORE_KEY, { ...f.settings, state: perDevice })
}

/** The store is account `uid`'s view, held for that account; the browser's own starts empty. Steps 1–5, above. */
function holdForItsAccount(f: Found, uid: string, now: number, live: boolean): Decision {
  const unlabelled = labelable(f)
  if (unlabelled && (f.cloudAccountId === '' && !labelStoreFor(uid))) return 'retry'
  // The bytes the record holds are the store as it is now: labelled.
  const raw = (unlabelled ? lsGet(PROJECT_STORE_KEY) : f.dataRaw) ?? JSON.stringify(emptyBrowserStore(f.originRef))
  if (!moveAsideForAccount(uid, raw, 'boot', now, f.settingsRaw ?? undefined, live) && !moveRefusedCopy(f, uid, now, live)) return 'retry'
  if (!keepPerDeviceSettings(f)) return 'retry'
  if (!lsSetJSON(PROJECT_STORE_KEY, emptyBrowserStore(f.originRef))) return 'retry'
  return finish('held')
}

/**
 * The settings a record keeps: the browser settings while they hold an account-held field, else none (only per-device
 * fields, which stay in `spert-settings` and which no reader takes from a record). So a decision run again after its
 * step 3 records nothing new about the settings (FX22).
 */
function accountSettingsRaw(raw: string | null, settings: Env | null): string | null {
  const state = settings?.state
  const perDevice: readonly string[] = PER_DEVICE_SETTINGS
  return state && Object.keys(state).some((k) => !perDevice.includes(k)) ? raw : null
}

export function decideLegacyStore(report: { uid: string } | null, now = Date.now(), first: { uid: string } | null = report): Decision {
  if (!awaitsLegacyDecision()) return 'none'
  const dataRaw = lsGet(PROJECT_STORE_KEY)
  const data = parse(dataRaw)
  const settingsRaw = lsGet(SETTINGS_STORE_KEY)
  const settings = parse(settingsRaw)
  const found: Found = {
    dataRaw, data, settingsRaw: accountSettingsRaw(settingsRaw, settings), settings,
    cloudAccountId: text(data?.state?.cloudAccountId), originRef: text(data?.state?._originRef),
  }
  // FX3: a labelled store is its account's, whatever auth reports; only an unlabelled one waits for the report.
  const owner = found.cloudAccountId !== '' ? found.cloudAccountId : report?.uid ?? null
  return owner === null ? finish('browser') : holdForItsAccount(found, owner, now, first !== null && first.uid === owner)
}
