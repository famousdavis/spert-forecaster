// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { TOS_VERSION } from '@/features/auth/lib/tos'
import {
  ACCEPTANCE_KEY,
  BOOT_KEY,
  HINT_KEY,
  LEGACY_DECIDE_KEY,
  LEGACY_TOS_PENDING_KEY,
  OLD_MODE_KEY,
  TOS_PENDING_KEY,
  readLegacyMode,
  type OldMode,
} from './keys'

/** Writes `value` at `key` only when the key is absent: a second tab, or a retried run, never changes it. */
function setIfAbsent(key: string, value: string): void {
  if (localStorage.getItem(key) === null) localStorage.setItem(key, value)
}

/**
 * The boot phase (ACCT26, v0.56.0; BUILD-SPEC §2). Runs once per browser, in the browser only, before any store
 * hydrates: `src/shared/state/storage.ts` calls it at module evaluation, and every persisted store imports that
 * module first. It identifies only what is certain with no account, from v0.55.1's keys:
 *
 * - `oldMode` (D10): `cloud` if the stored mode is `cloud`; else `local-signed-in` if a Terms acceptance of any version
 *   is stored; else `local`.
 * - the hint (§9.1), when the mode is `cloud` or an acceptance is stored. Stated false positives (Rev-ACCT-FC-L-15):
 *   an acceptance left by a sign-out before v0.47.2, which did not remove it; a mode an invitation set to `cloud`
 *   before any sign-in (v0.26.0+); the Terms ticked and the popup then closed. Each costs one bounded Restoring wait.
 * - `tosPending = '*'` only when the stored acceptance is the current `TOS_VERSION` (K6; Rev-ACCT-FC-L-26): verified
 *   once at the first settle, never a pass. The old `'true'` flag carries no version and is never turned into one.
 * - `legacyDecide` when the mode is `cloud`: `spert-data` may be an account's view or this browser's own work (the D3
 *   rule is not exact, contract §3.3), so it stays where it is, unshown and unwritten, until auth's first report
 *   decides it (D24 W-Q0, F2). **Nothing is moved or copied here.**
 *
 * Order: the marker first (Story Map's L2-03), then each record only if absent. If the marker cannot be written the
 * run stops and the next load retries. On a later load it removes the retired `spert_tos_write_pending` (P8: never on
 * the load that read it). The whole body is one `try`: a failure is logged and the app renders.
 */
export function runBootPhase(): void {
  try {
    if (localStorage.getItem(BOOT_KEY) !== null) {
      localStorage.removeItem(LEGACY_TOS_PENDING_KEY)
      return
    }
    const mode = readLegacyMode()
    const acceptance = localStorage.getItem(ACCEPTANCE_KEY)
    const accepted = acceptance !== null && acceptance !== ''
    localStorage.setItem(BOOT_KEY, '1')
    const old: OldMode = mode === 'cloud' ? 'cloud' : accepted ? 'local-signed-in' : 'local'
    setIfAbsent(OLD_MODE_KEY, old)
    if (mode === 'cloud' || accepted) setIfAbsent(HINT_KEY, '1')
    if (acceptance === TOS_VERSION) setIfAbsent(TOS_PENDING_KEY, '*')
    if (mode === 'cloud') setIfAbsent(LEGACY_DECIDE_KEY, '1')
  } catch (e) {
    console.error('[spert-account] boot phase failed; it runs again on the next load', e)
  }
}
