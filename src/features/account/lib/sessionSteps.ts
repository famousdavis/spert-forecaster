// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { signOut as firebaseSignOut } from 'firebase/auth'
import { auth, replaceFirestore } from '@/shared/firebase/config'
import { clearTosCache } from '@/features/auth/lib/tos'
import { bumpSimulationGeneration } from '@/shared/lib/simulation-generation'
import { useProjectStore } from '@/shared/state/project-store'
import { useSettingsStore } from '@/shared/state/settings-store'
import { CHANGELOG_PREFIX, HINT_KEY, UNSENT_PREFIX, changelogKey, lsKeys, lsRemove, lsSet, lsSetJSON } from './keys'
import { PER_DEVICE_SETTINGS, resetWithoutPersisting, setPersistTarget } from './persistTarget'
import { clearTosPending, endConnectAi } from './authSteps'
import { endSession } from './sessionEnd'
import { forgetTouched } from './touched'
import { forgetAccountRows } from './accountRows'
import { readItem } from './items'
import { listAllRecords, removeRecord } from './records'
import { stopSync } from './syncStop'
import { holdableIds, outstanding, reset as resetWriteRegistry, unholdable, waiting } from './writeRegistry'
import { forgetAccountSettings } from './accountSettingsRead'
import { projectPrefOf, type ProjectPref } from '@/shared/lib/project-prefs'

/**
 * The account session's browser-side steps (ACCOUNT-CONTRACT §6.2, §8, §9.3; BUILD-SPEC §8), outside React so every
 * sign-out kind runs the same code in the same order. Nothing here changes this browser's own projects or settings (I4):
 * the in-memory reset runs before Firebase is told (§8 step 5: Firebase calls the auth listener with `null` before
 * `signOut` resolves, so nothing of the session may change a store after it), it is never written to the browser's
 * records whatever the target (`resetWithoutPersisting`), and only after it do the stores re-read this browser's own
 * records (step 6, the caller's `showBrowserStore`).
 */

// ── Holds (§8.1 K8, I3, D12) ──────────────────────────────────────────────────────────────────────────────────────

/** A project held for an account at a sign-out: the whole project and its sprints, from the page's memory. */
export interface UnsentRecord {
  sourceId: string
  name: string
  /** The project was shared with this person (their role was editor or viewer), read from `projectRoles`. */
  shared: boolean
  heldAt: number
  project: unknown
  sprints: unknown[]
  /**
   * The project's tile colour and archive in the account at the hold (contract §3.4: per-item preferences follow held
   * items). They travel with the held project when this account moves it, under the same cap (P7). Absent: none.
   */
  pref?: ProjectPref
}

export const unsentKey = (uid: string, heldId: string): string => `${UNSENT_PREFIX}${uid}:${heldId}`

export interface HoldOutcome {
  held: number
  /** Something unsettled could not be held (a delete, a settings or tile-colour write, a project no longer in memory, a refused store). */
  lost: boolean
}

/** What a sign-out would hold now: every project with an unsettled or waiting write, and whether anything else is unsent. */
export function unsentNow(): { ids: string[]; lost: boolean } {
  const list = outstanding()
  const wait = waiting()
  const lost = unholdable(list).some((e) => e.kind !== 'move') || wait.other
  return { ids: holdableIds(list, wait), lost }
}

/** The held project's colour and archive as the account's settings show them now (none until they have been read). */
function prefAtHold(id: string): { pref?: ProjectPref } {
  const pref = projectPrefOf(useSettingsStore.getState().projectPrefs, id)
  return pref.color || pref.archived ? { pref: { ...pref } } : {}
}

/** Holds `ids` for `uid` from the project store: `spert_acct:unsent:{uid}:{heldId}`, a new id from `crypto`. */
export function holdForAccount(uid: string, ids: readonly string[], lostAlready = false, now: number = Date.now()): HoldOutcome {
  const s = useProjectStore.getState()
  let held = 0
  let lost = lostAlready
  for (const id of ids) {
    const project = s.projects.find((p) => p.id === id)
    if (!project) {
      lost = true
      continue
    }
    const role = s.projectRoles[id]
    const rec: UnsentRecord = {
      sourceId: id,
      name: project.name,
      shared: role === 'editor' || role === 'viewer',
      heldAt: now,
      project,
      sprints: s.sprints.filter((sp) => sp.projectId === id),
      ...prefAtHold(id),
    }
    if (lsSetJSON(unsentKey(uid, crypto.randomUUID()), rec)) held++
    else lost = true
  }
  return { held, lost }
}

// ── In-memory state ──────────────────────────────────────────────────────────────────────────────────────────────

/** The settings the account holds, back to their defaults; the per-device ones stay. Emits nothing. */
function resetAccountSettingsInMemory(): void {
  const initial = useSettingsStore.getInitialState() as unknown as Record<string, unknown>
  const patch: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(initial)) {
    if (typeof v === 'function' || k === '_isCloudUpdate') continue
    if ((PER_DEVICE_SETTINGS as readonly string[]).includes(k)) continue
    patch[k] = structuredClone(v)
  }
  useSettingsStore.setState(patch)
}

/**
 * Resets every session-scoped thing in memory: projects, sprints, the viewed project, forecast inputs, burn-up
 * configs, the roles, the cloud flags, the run records (`useForecastResultsStore.clearAll()`), in-flight simulations,
 * and the account-held settings. Whatever the target, none of it is written to `spert-data` or `spert-settings`
 * (`resetWithoutPersisting`), and neither store writes them again until it has re-read them (`showBrowserStore`).
 */
export function resetInMemory(): void {
  resetWithoutPersisting(['projects', 'settings'], () => {
    bumpSimulationGeneration()
    useProjectStore.getState().clearProjectsOnSignOut()
    resetAccountSettingsInMemory()
    // Nothing of any account's settings has been read in the next session yet: its account-held settings are
    // read-only until they are (BUILD-SPEC §7).
    forgetAccountSettings()
  })
}

/** Signed out: the stores read this browser's own records again (I4). */
export async function showBrowserStore(): Promise<void> {
  setPersistTarget('browser')
  await useProjectStore.persist.rehydrate()
  await useSettingsStore.persist.rehydrate()
}

// ── Keys a session leaves ────────────────────────────────────────────────────────────────────────────────────────

export function writeHint(): void {
  lsSet(HINT_KEY, '1')
}

/** Step 4: the hint and the stored acceptance; `tosPending` too only at a sign-out by choice (and §9.3). */
export function removeHintAndAcceptance(withTosPending: boolean): void {
  lsRemove(HINT_KEY)
  clearTosCache()
  if (withTosPending) clearTosPending()
}

/**
 * P5 (L-20): a `kept` record, of any account, whose browser copy is gone is no I8 exception any more, and goes.
 * Every other record stays (`pending` until its own account resolves it; `moved` until Close or its phase).
 */
export function dropOrphanKeptRecords(): void {
  for (const r of listAllRecords()) {
    if (r.rec.state === 'kept' && readItem(r.uid, r.src, r.id) === null) removeRecord(r.uid, r.src, r.id)
  }
}

/** §9.3: a load that settles signed out removes what a session that ended while the page was closed left behind. */
export function cleanUpSignedOutLoad(): void {
  removeHintAndAcceptance(true)
  for (const k of lsKeys(CHANGELOG_PREFIX)) lsRemove(k)
  dropOrphanKeptRecords()
}

// ── The shared steps (§8) ────────────────────────────────────────────────────────────────────────────────────────

export interface SharedStepOptions {
  /** The account whose session ends: its change log is removed, and its holds are written under it. */
  uid: string | null
  /** Holds to write at their place in the order (computed by the caller BEFORE the steps start). */
  hold?: { ids: readonly string[]; lost: boolean }
  /** Steps 4 (the hint and acceptance) — never at a change of person. */
  removeHint: boolean
  /** Step 4 removes `tosPending` too: a sign-out by choice only. */
  byChoice: boolean
  /** Step 5: call Firebase `signOut` (never at a change of person, never at §8.3). */
  signOut: boolean
  /** Runs just before `signOut`: the page records that the sign-out is its own (§8.1, Story Map v0.62.1). */
  beforeSignOut?: () => void
}

/**
 * The shared steps, in order (§8; BUILD-SPEC §8): the session ends (every locked step waiting on the network gives up,
 * a late acceptance write caches nothing, the touched set is forgotten); (1) sync stops, explicitly; (2) Connect AI ends,
 * the holds are written (from memory, so before the reset), the registry is forgotten and the Firestore instance
 * replaced — before steps 3–5; (3) the account's change log; (4) the hint and the acceptance; then the in-memory state
 * is reset; (5) `signOut`, the LAST step that may change a store: Firebase calls the auth listener with `null` before
 * its promise settles. The caller then only reads the browser's store back (sign-outs, step 6) and goes to the Projects
 * tab.
 */
export async function runSharedSteps(opts: SharedStepOptions): Promise<HoldOutcome> {
  endSession()
  forgetTouched()
  forgetAccountRows()
  stopSync()
  endConnectAi()
  const outcome = opts.hold && opts.uid ? holdForAccount(opts.uid, opts.hold.ids, opts.hold.lost) : { held: 0, lost: opts.hold?.lost ?? false }
  resetWriteRegistry()
  await replaceFirestore()
  if (opts.uid) lsRemove(changelogKey(opts.uid))
  if (opts.removeHint) removeHintAndAcceptance(opts.byChoice)
  resetInMemory()
  if (opts.signOut && auth) {
    opts.beforeSignOut?.()
    try {
      await firebaseSignOut(auth)
    } catch (e) {
      console.error('[spert-account] sign-out failed:', e instanceof Error ? e.message : 'unknown')
    }
  }
  return outcome
}
