// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { LEGACY_DECIDE_KEY, LEGACY_MODE_KEY, awaitsLegacyDecision, lsGet, lsRemove, lsSet, lsSetJSON } from './keys'
import {
  PER_DEVICE_SETTINGS,
  PROJECT_STORE_KEY,
  SETTINGS_STORE_KEY,
  emptyBrowserStore,
  moveAsideForAccount,
} from './persistTarget'

/**
 * The decision about a cloud-mode store left by v0.55.1 or earlier (ACCT26 D24 W-Q0; F1, F2, F5; C2-09). The boot
 * phase left `spert-data` and `spert-settings` in place, unshown and unwritten (`legacyDecide`). **Auth's first report
 * in this page decides them**, once:
 *
 * - **No user reported:** no session lives in this browser, so the store is what every release since it was written
 *   has shown signed out and editable (Omar's mode stuck at `cloud` before v0.24.2; Ivy's invitation switch since
 *   v0.26.0). It stays where it is as this browser's own, `cloudAccountId` cleared so the router reads it as such.
 *   Settings stay too, except Export Attribution when `cloudAccountId` names an account: an account was live here, so
 *   the value is that person's (C2-09). It is held for that account (W-Q2's fill) and cleared from the browser's.
 * - **User X reported:** the store is an account's view, X's (or `cloudAccountId`'s): moved aside for that account
 *   (`origin: 'boot'`), read back, then the browser store is rewritten empty (keeping `_originRef`) and the browser
 *   settings keep only their per-device fields. Whatever happens next (a Terms sign-out, "Continue without signing
 *   in"), it waits for its account and never becomes the browser's (F1). If storage refuses the record, nothing
 *   changes and the next report decides again: the store stays unshown and unwritten.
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
  return result
}

/** No user reported: the store stays where it is as this browser's own. */
function keepAsBrowserOwn(f: Found, now: number): Decision {
  if (f.cloudAccountId === '') return finish('browser')
  const exportName = text(f.settings?.state?.exportName)
  const exportId = text(f.settings?.state?.exportId)
  if (exportName !== '' || exportId !== '') {
    const held = JSON.stringify({ state: { exportName, exportId }, version: 0 })
    if (!moveAsideForAccount(f.cloudAccountId, JSON.stringify(emptyBrowserStore(f.originRef)), 'boot', now, held)) return 'retry'
    if (f.settings) lsSetJSON(SETTINGS_STORE_KEY, { ...f.settings, state: { ...f.settings.state, exportName: '', exportId: '' } })
  }
  if (f.data) lsSetJSON(PROJECT_STORE_KEY, { ...f.data, state: { ...f.data.state, cloudAccountId: '' } })
  return finish('browser')
}

/** User X reported: the store is an account's view, held for that account; the browser's own starts empty. */
function holdForItsAccount(f: Found, reportedUid: string, now: number): Decision {
  const uid = f.cloudAccountId !== '' ? f.cloudAccountId : reportedUid
  const raw = f.dataRaw ?? JSON.stringify(emptyBrowserStore(f.originRef))
  if (!moveAsideForAccount(uid, raw, 'boot', now, f.settingsRaw ?? undefined)) return 'retry'
  if (!lsSetJSON(PROJECT_STORE_KEY, emptyBrowserStore(f.originRef))) return 'retry'
  if (f.settings) {
    const perDevice: Record<string, unknown> = {}
    for (const k of PER_DEVICE_SETTINGS) if (f.settings.state && k in f.settings.state) perDevice[k] = f.settings.state[k]
    lsSetJSON(SETTINGS_STORE_KEY, { ...f.settings, state: perDevice })
  }
  return finish('held')
}

export function decideLegacyStore(report: { uid: string } | null, now = Date.now()): Decision {
  if (!awaitsLegacyDecision()) return 'none'
  const dataRaw = lsGet(PROJECT_STORE_KEY)
  const data = parse(dataRaw)
  const settingsRaw = lsGet(SETTINGS_STORE_KEY)
  const found: Found = {
    dataRaw, data, settingsRaw, settings: parse(settingsRaw),
    cloudAccountId: text(data?.state?.cloudAccountId), originRef: text(data?.state?._originRef),
  }
  return report === null ? keepAsBrowserOwn(found, now) : holdForItsAccount(found, report.uid, now)
}
