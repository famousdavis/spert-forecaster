// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { useSyncExternalStore } from 'react'
import type { PersistStorage, StorageValue } from 'zustand/middleware'
import { runBootPhase } from './boot'
import { moveInChunks } from './chunkedMove'
import { awaitsLegacyDecision, freshLegacyKey, hasHint, legacyKey, legacyPrefix, lsGet, lsKeys, lsJSON, lsSet, lsSetJSON } from './keys'

/**
 * Where the two persisted stores read and write (ACCT26, v0.56.0; BUILD-SPEC §3). One project store and one settings
 * store serve every screen; their `persist` storage is routed by the SESSION, never by a mode:
 *
 * - `'browser'` (settled signed out, or no Firebase): `spert-data` and `spert-settings`, this browser's own.
 * - `'account'` (restoring with the hint, and signed in): the project store persists NOWHERE (no account cache, so
 *   nothing of an account outlives its session, I8); the settings store reads and writes only its per-device fields
 *   in the browser record. So no write of a signed-in session ever reaches this browser's own projects or settings
 *   (I4, I12).
 *
 * The initial target is `'account'` exactly when the boot phase's hint is present and Firebase is configured, so a
 * page restoring a session never puts this browser's projects in memory (I10). It is read lazily, after the boot phase.
 *
 * Two guards in the browser route (contract §3.3, D24; Rev-ACCT-FC-C-03, F2):
 * - a `spert-data` awaiting auth's first report (`legacyDecide`) is never shown and never written;
 * - a `spert-data` holding a `cloudAccountId` (only a v0.55.1 tab still open writes one now) is an account's view: it
 *   is moved aside, for that account only, and never shown signed out. If storage refuses the copy, it is moved one
 *   project at a time instead (FX14, `chunkedMove.ts`); if even that stops, it is neither shown nor written over.
 *
 * And one for both stores, whatever the target: an in-memory reset is never written to the browser's records
 * (`resetWithoutPersisting`, FX1). While the project store's memory is not this browser's records (a reset, or a
 * stand-in read while the store is held), the page shows the waiting body, never an editable list (FX5).
 */

// The boot phase runs here, at this module's evaluation, so it has run before either store hydrates through it.
if (typeof window !== 'undefined') runBootPhase()

export type PersistTarget = 'browser' | 'account'

/**
 * The build has Firebase config: the same two values `config.ts`'s `isFirebaseAvailable` checks, read here directly
 * (Next.js inlines `NEXT_PUBLIC_*` at build), so this module does not depend on the Firebase SDK's initialisation.
 */
export function firebaseConfigured(): boolean {
  return typeof window !== 'undefined' && !!process.env.NEXT_PUBLIC_FIREBASE_API_KEY && !!process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID
}

let target: PersistTarget | null = null

export function getPersistTarget(): PersistTarget {
  if (target === null) target = firebaseConfigured() && hasHint() ? 'account' : 'browser'
  return target
}

export function setPersistTarget(next: PersistTarget): void {
  target = next
  notifyBrowserSettingsHeld()
}

/** Tests only: forget the target, so the next read decides it again from the hint (and forget the reset guard). */
export function resetPersistTargetForTests(): void {
  target = null
  sealDepth = 0
  setProjectsUnread(false)
  setSettingsUnread(false)
}

// ── The reset guard (FX1; ACCOUNT-CONTRACT §8 step 5, I4) ────────────────────────────────────────────────────────

/**
 * An in-memory reset of the persisted stores (a session's end, a new session) never reaches this browser's own records,
 * WHATEVER the target is when it runs. Firebase calls the auth listener with `null` before `signOut` resolves (§8 step
 * 5), and a session can end while the page still shows this browser's store (a Terms sign-out at a settle with no
 * hint), so the target is not proof on its own.
 *
 * - While `reset` runs, neither store writes anything to the browser: not `spert-data`, not `spert-settings`, not even
 *   the settings' per-device fields.
 * - After it, until a store reads this browser's records again (a rehydrate with the target `'browser'`), its memory is
 *   the reset, not those records: the project store writes nothing to `spert-data`, and the settings store writes only
 *   its per-device fields. Settling signed out re-reads them (`browserViewUnread`).
 */
export type ResetStore = 'projects' | 'settings'
let sealDepth = 0
const unread: Record<ResetStore, boolean> = { projects: false, settings: false }

export function resetWithoutPersisting(stores: readonly ResetStore[], reset: () => void): void {
  for (const s of stores) {
    if (s === 'projects') setProjectsUnread(true)
    else setSettingsUnread(true)
  }
  sealDepth++
  try {
    reset()
  } finally {
    sealDepth--
  }
}

/** A reset has not yet been replaced in memory by this browser's records: settling signed out must re-read them. */
export function browserViewUnread(): boolean {
  return unread.projects || unread.settings
}

// ── The project store's memory is not this browser's records (FX5) ────────────────────────────────────────────────

/*
 * True after a reset (above) and after a read that found `spert-data` held (awaiting its decision, or an account's view
 * that could not be moved aside): the store then holds an empty stand-in and the router drops every write to it. Signed
 * out, the page shows the waiting body while this is true, never an editable list (Rev-ACCT-FCPR-C §2.3: "Continue
 * without signing in" before any auth report). A read of the usable store clears it.
 */
const unreadListeners = new Set<() => void>()

function setProjectsUnread(next: boolean): void {
  if (unread.projects === next) return
  unread.projects = next
  for (const l of unreadListeners) l()
}

/** The project store's memory is not this browser's records (a reset, or a stand-in for a held store). */
export function browserProjectsUnread(): boolean {
  return unread.projects
}

function subscribeProjectsUnread(listener: () => void): () => void {
  unreadListeners.add(listener)
  return () => { unreadListeners.delete(listener) }
}

/** `browserProjectsUnread()` for a component. The server renders false (it has no browser store). */
export function useBrowserProjectsUnread(): boolean {
  return useSyncExternalStore(subscribeProjectsUnread, browserProjectsUnread, () => false)
}

// ── The project store: `spert-data` ──────────────────────────────────────────────────────────────────────────────

export const PROJECT_STORE_KEY = 'spert-data'

/** The persisted fields (`partialize`): an empty browser store keeps only this browser's `_originRef`. */
export interface PersistedProjects {
  projects: unknown[]
  sprints: unknown[]
  _originRef: string
  _changeLog: unknown[]
  cloudAccountId: string
}

type Envelope = StorageValue<Partial<PersistedProjects>>

function parseEnvelope(raw: string | null): Envelope | null {
  if (raw === null) return null
  try {
    const v = JSON.parse(raw) as Envelope | null
    return v !== null && typeof v === 'object' ? v : null
  } catch {
    return null
  }
}

function originOf(env: Envelope | null): string {
  const o = env?.state?._originRef
  return typeof o === 'string' ? o : ''
}

export function emptyBrowserStore(originRef: string): Envelope {
  return { state: { projects: [], sprints: [], _originRef: originRef, _changeLog: [], cloudAccountId: '' }, version: 0 }
}

function cloudAccountIdOf(env: Envelope | null): string {
  const id = env?.state?.cloudAccountId
  return typeof id === 'string' ? id : ''
}

/** A legacy record as the router and the decision write it (BUILD-SPEC §1). */
export interface LegacyRecord {
  origin: 'boot' | 'later'
  at: number
  raw: string
  settingsRaw?: string
  /**
   * Auth's first report in the deciding page named the store's owner (`first.uid === owner`, FX18): W-Q2 fills Export
   * Attribution only from a `'boot'` record with `live: true`. The router decides at no report, so its records
   * (`'later'`) carry false. Absent only on a record written by a build of this release before it was recorded.
   */
  live?: boolean
}

/**
 * Moves a `spert-data` string aside for `uid` (`origin: 'later'`), unless a record of that uid already holds the same
 * bytes (with the same settings; any settings when this move carries none: FX22, a decision run again after it kept
 * only the per-device settings, and a later copy with no settings would hide the record's tile colours). Returns false
 * when storage refused the record: the caller then moves it one project at a time (`moveInChunks`), and if that stops
 * too, leaves `spert-data` as it is.
 *
 * FX21: it never writes over a different record. If `{at}` already holds other content (another store moved for this
 * uid in the same millisecond, in this page or another tab), the record takes the next free key, `{at}:{i}`
 * (`freshLegacyKey`), which sorts after it.
 */
export function moveAsideForAccount(uid: string, raw: string, origin: LegacyRecord['origin'], now = Date.now(), settingsRaw?: string, live = false): boolean {
  for (const k of lsKeys(legacyPrefix(uid))) {
    const r = lsJSON<LegacyRecord>(k)
    if (r && r.raw === raw && (r.settingsRaw === settingsRaw || settingsRaw === undefined)) return true
  }
  const rec: LegacyRecord = { origin, at: now, raw, ...(settingsRaw === undefined ? {} : { settingsRaw }), live }
  const value = JSON.stringify(rec)
  let key = legacyKey(uid, now)
  const there = lsGet(key)
  if (there !== null && there !== value) key = freshLegacyKey(uid, now)
  if (!lsSet(key, value)) return false
  return lsGet(key) === value
}

/**
 * Makes `spert-data` safe to show and write as this browser's own: true when it is (or has just been made) the
 * browser's own; false when it must stay unshown and unwritten (awaiting a decision, or an account view that could not
 * be moved aside).
 */
function browserStoreUsable(now: number): boolean {
  if (awaitsLegacyDecision()) return false
  const raw = lsGet(PROJECT_STORE_KEY)
  const env = parseEnvelope(raw)
  const uid = cloudAccountIdOf(env)
  if (raw === null || uid === '') return true
  // FX14: a refused copy is moved one project at a time; only if that stops too does the store stay held.
  if (!moveAsideForAccount(uid, raw, 'later', now) && !moveInChunks(uid, 'later', now, false)) return false
  return lsSetJSON(PROJECT_STORE_KEY, emptyBrowserStore(originOf(env)))
}

export const projectStorage: PersistStorage<Partial<PersistedProjects>> = {
  getItem: (name) => {
    if (typeof window === 'undefined' || getPersistTarget() === 'account') return null
    const usable = browserStoreUsable(Date.now())
    // A held store is read as an empty stand-in, which is not this browser's records (FX5).
    setProjectsUnread(!usable)
    if (!usable) return emptyBrowserStore(originOf(parseEnvelope(lsGet(name))))
    return parseEnvelope(lsGet(name))
  },
  setItem: (name, value) => {
    if (typeof window === 'undefined' || getPersistTarget() === 'account') return
    // During a reset too: `resetWithoutPersisting` marks the store unread before the reset runs. And while it holds
    // the stand-in for a held store (FX5).
    if (unread.projects) {
      console.error('[spert-account] this browser\'s projects have not been read (since a reset, or while held); the change is kept in memory only')
      return
    }
    if (!browserStoreUsable(Date.now())) {
      console.error('[spert-account] this browser\'s store is held for a decision; the change is kept in memory only')
      return
    }
    lsSet(name, JSON.stringify(value))
  },
  removeItem: () => {
    // The browser store is never removed by the app (I4).
  },
}

// ── The settings store: `spert-settings` ─────────────────────────────────────────────────────────────────────────

export const SETTINGS_STORE_KEY = 'spert-settings'

/** Settings that stay this device's whatever the session (contract §3.1): the local-storage caution switch. */
export const PER_DEVICE_SETTINGS = ['suppressLocalStorageWarning'] as const

type SettingsEnvelope = StorageValue<Record<string, unknown>>

function perDeviceOnly(state: Record<string, unknown> | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const k of PER_DEVICE_SETTINGS) if (state && k in state) out[k] = state[k]
  return out
}

function readSettings(name: string): SettingsEnvelope | null {
  const v = lsJSON<SettingsEnvelope>(name)
  return v !== null && typeof v === 'object' ? v : null
}

/** True while the browser record's account-held fields may be shown and written as this browser's own. */
function browserSettingsUsable(): boolean {
  return getPersistTarget() === 'browser' && !awaitsLegacyDecision()
}

// ── The settings store's account-held fields are held (FX17) ─────────────────────────────────────────────────────

/*
 * The ONE predicate for "the settings store writes only its per-device fields to the browser record": the record is
 * not usable as this browser's own (`browserSettingsUsable`: the account's target, or awaiting its decision), or the
 * store's memory is not that record (a reset, or a read made while it was not usable, not yet read again). The router
 * (`settingsStorage.setItem`) and the Settings tab (`useBrowserSettingsHeld`, accountHeld.ts) both key off it, so signed
 * out an account-held field is never edited only to be dropped: its section shows the waiting body instead.
 *
 * The change signal fires at every change of an input it reads in this page: the target, `unread.settings`, and the
 * decision (`decide.ts` calls `notifyBrowserSettingsHeld`).
 */
const settingsHeldListeners = new Set<() => void>()

export function notifyBrowserSettingsHeld(): void {
  for (const l of settingsHeldListeners) l()
}

function setSettingsUnread(next: boolean): void {
  if (unread.settings === next) return
  unread.settings = next
  notifyBrowserSettingsHeld()
}

/** The settings store's account-held fields are not this browser's to write now (signed in, they are the account's). */
export function browserSettingsHeld(): boolean {
  return !browserSettingsUsable() || unread.settings
}

export function subscribeBrowserSettingsHeld(listener: () => void): () => void {
  settingsHeldListeners.add(listener)
  return () => { settingsHeldListeners.delete(listener) }
}

export const settingsStorage: PersistStorage<Record<string, unknown>> = {
  getItem: (name) => {
    if (typeof window === 'undefined') return null
    const env = readSettings(name)
    // A read of the usable record replaces memory with it; any other read leaves memory not this browser's (FX17).
    const usable = browserSettingsUsable()
    setSettingsUnread(!usable)
    if (usable) return env
    return env ? { state: perDeviceOnly(env.state), version: env.version } : null
  },
  setItem: (name, value) => {
    // During a reset nothing, not even the per-device fields (the reset leaves them as they are).
    if (typeof window === 'undefined' || sealDepth > 0) return
    if (!browserSettingsHeld()) {
      lsSet(name, JSON.stringify(value))
      return
    }
    // Only the per-device fields reach the browser record; its account-held fields stay as they are.
    const env = readSettings(name) ?? { state: {}, version: value.version }
    lsSet(name, JSON.stringify({ ...env, state: { ...(env.state ?? {}), ...perDeviceOnly(value.state) } }))
  },
  removeItem: () => {
    // The browser record is never removed by the app (I4).
  },
}
