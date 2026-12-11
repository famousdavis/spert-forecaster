// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * The browser keys of the account contract (ACCT26, v0.56.0; BUILD-SPEC §1), and localStorage helpers that never
 * throw. Every new key is under `spert_acct:`.
 *
 * | Key | Holds |
 * |---|---|
 * | `spert_acct:boot` | `'1'`: the boot phase has run in this browser |
 * | `spert_acct:oldMode` | `'cloud'` \| `'local-signed-in'` \| `'local'`; consumed at the first signed-in settle (R5) |
 * | `spert_acct:hint` | `'1'` while a session lives here (no identity in it) |
 * | `spert_acct:tosPending` | `'*'` (verify once), or JSON `{uid, version}` (an acceptance record still owed) |
 * | `spert_acct:legacyDecide` | `'1'`: `spert-data` is a cloud-mode store awaiting auth's first report (D24 W-Q0) |
 * | `spert_acct:legacy:{uid}:{at}` | a legacy account store moved aside, waiting for its account (BUILD-SPEC §4–5) |
 * | `spert_acct:legacy:{uid}:{at}:{i}` | the same, written by a move made one project at a time (FX14, `chunkedMove.ts`), or when `{at}` held another record (FX21) |
 * | `spert_acct:upload:{uid}:{src}:{id}` | an upload record `{accountId, at, fp, state, name}` |
 * | `spert_acct:unsent:{uid}:{heldId}` | changes held for an account at a sign-out |
 * | `spert_acct:dismissed:{uid}` | candidate keys dismissed by "Don't show again for these" |
 * | `spert_acct:movedLine` | `{n, at}`: projects moved out of this browser since the last "Got it" |
 * | `spert_acct:lockfallback:{uid}` | `{ts}`: the account lock where Web Locks are missing |
 * | `spert_acct:changelog:{uid}` | the signed-in session's change log, per device, removed at sign-out (D24 W-Q3) |
 */

export const ACCT_PREFIX = 'spert_acct:'
export const BOOT_KEY = 'spert_acct:boot'
export const OLD_MODE_KEY = 'spert_acct:oldMode'
export const HINT_KEY = 'spert_acct:hint'
export const TOS_PENDING_KEY = 'spert_acct:tosPending'
export const LEGACY_DECIDE_KEY = 'spert_acct:legacyDecide'
export const LEGACY_PREFIX = 'spert_acct:legacy:'
export const UPLOAD_PREFIX = 'spert_acct:upload:'
export const UNSENT_PREFIX = 'spert_acct:unsent:'
export const DISMISSED_PREFIX = 'spert_acct:dismissed:'
export const MOVED_LINE_KEY = 'spert_acct:movedLine'
export const LOCK_FALLBACK_PREFIX = 'spert_acct:lockfallback:'
export const CHANGELOG_PREFIX = 'spert_acct:changelog:'

// ── Keys earlier releases wrote, which this one reads ────────────────────────────────────────────────────────────

/** v0.21.0–v0.55.1's storage mode, raw `'local'` | `'cloud'`. Read only by the boot phase (Step 1b §3). */
export const LEGACY_MODE_KEY = 'spert-storage-mode'
/** v0.22.0–v0.55.1's stored Terms acceptance (the version string). */
export const ACCEPTANCE_KEY = 'spert_tos_accepted_version'
/** v0.22.0–v0.55.1's `'true'`: an acceptance write owed to whoever signed in next. Retired (K6). */
export const LEGACY_TOS_PENDING_KEY = 'spert_tos_write_pending'
/** v0.54.9–v0.55.1's `{uid: {localId: cloudId}}`. Read by the recogniser, never written. */
export const LEGACY_MIGRATION_IDS_KEY = 'spert-migration-ids'

export type OldMode = 'cloud' | 'local-signed-in' | 'local'
export type TosPending = '*' | { uid: string; version: string }

export const legacyKey = (uid: string, at: number): string => `${LEGACY_PREFIX}${uid}:${at}`
export const legacyPrefix = (uid: string): string => `${LEGACY_PREFIX}${uid}:`

/**
 * A key for a record of `uid` written at `at` by a move made one project at a time (FX14), or by a copy whose `{at}`
 * already holds another record (FX21): `{at}:{i}`, with `i` one past
 * the highest index already used at that millisecond. So it never replaces an existing record, and among the records of
 * one millisecond it sorts after every earlier one (`legacySeq`).
 */
export function freshLegacyKey(uid: string, at: number): string {
  const base = `${legacyKey(uid, at)}:`
  let max = 0
  for (const k of lsKeys(base)) {
    const n = Number(k.slice(base.length))
    if (Number.isInteger(n) && n > max) max = n
  }
  return `${base}${max + 1}`
}

/** A record key's place among the records of `uid` written in one millisecond: `i` for `{at}:{i}`, 0 for `{at}`. */
export function legacySeq(uid: string, key: string): number {
  const parts = key.slice(legacyPrefix(uid).length).split(':')
  const n = parts.length === 2 ? Number(parts[1]) : 0
  return Number.isInteger(n) ? n : 0
}
export const changelogKey = (uid: string): string => `${CHANGELOG_PREFIX}${uid}`

// ── Safe localStorage (never throws) ─────────────────────────────────────────────────────────────────────────────

export function lsGet(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

/** False when storage refused the write (full or unavailable). */
export function lsSet(key: string, value: string): boolean {
  try {
    localStorage.setItem(key, value)
    return true
  } catch {
    return false
  }
}

export function lsRemove(key: string): void {
  try {
    localStorage.removeItem(key)
  } catch {
    // nothing to remove
  }
}

/** Every localStorage key starting with `prefix`, from a snapshot (safe to remove while walking). */
export function lsKeys(prefix: string): string[] {
  const out: string[] = []
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i)
      if (k !== null && k.startsWith(prefix)) out.push(k)
    }
  } catch {
    // unavailable
  }
  return out
}

/** The parsed JSON at `key`, or null when absent, unreadable or not JSON. The caller checks the shape. */
export function lsJSON<T>(key: string): T | null {
  const raw = lsGet(key)
  if (raw === null) return null
  try {
    return JSON.parse(raw) as T
  } catch {
    return null
  }
}

/** Writes `value` as JSON; false when it cannot be serialised or storage refused. */
export function lsSetJSON(key: string, value: unknown): boolean {
  let raw: string
  try {
    raw = JSON.stringify(value)
  } catch {
    return false
  }
  return lsSet(key, raw)
}

// ── Typed reads ──────────────────────────────────────────────────────────────────────────────────────────────────

export function hasHint(): boolean {
  return lsGet(HINT_KEY) === '1'
}

export function readOldMode(): OldMode | null {
  const v = lsGet(OLD_MODE_KEY)
  return v === 'cloud' || v === 'local-signed-in' || v === 'local' ? v : null
}

export function awaitsLegacyDecision(): boolean {
  return lsGet(LEGACY_DECIDE_KEY) === '1'
}

/** `'*'`, a `{uid, version}` pair of strings, or null for anything else. */
export function readTosPending(): TosPending | null {
  const raw = lsGet(TOS_PENDING_KEY)
  if (raw === null) return null
  if (raw === '*') return '*'
  try {
    const v = JSON.parse(raw) as { uid?: unknown; version?: unknown } | null
    return v !== null && typeof v === 'object' && typeof v.uid === 'string' && typeof v.version === 'string'
      ? { uid: v.uid, version: v.version }
      : null
  } catch {
    return null
  }
}

/**
 * The legacy storage mode as v0.21.0–v0.55.1 wrote it: the raw string. Every release wrote it raw (Rev-ACCT-FC-L-16);
 * a JSON envelope is parsed too, defensively, as the v0.24.2–v0.55.1 mode store did.
 */
export function readLegacyMode(): 'local' | 'cloud' {
  const raw = lsGet(LEGACY_MODE_KEY)
  if (raw === 'cloud' || raw === 'local') return raw
  if (raw === null) return 'local'
  try {
    const mode = (JSON.parse(raw) as { state?: { mode?: unknown } } | null)?.state?.mode
    return mode === 'cloud' ? 'cloud' : 'local'
  } catch {
    return 'local'
  }
}
