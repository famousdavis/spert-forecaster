// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// T12 (I1, I2, I3, adoption; ACCOUNT-CONTRACT §14; Step 1b §4's T12 captures) over the stored states the contract
// names and Forecaster's own extras, each CAPTURED from the release that wrote it (fixtures/, copied unchanged from
// acct26-evidence/Pilot-ACCT-FC/capture/out; synthetic data only):
//   v0551-signed-out-local.json                              10de9a70caf608c3f0dc1e5c776a646d
//   v0551-signed-in-local.json                               0e5189a5a43a46bcaaff186b0cfd8d6d
//   v0551-cloud-first-load-pending.json                      48710c86d64cd32f12031c6cc66009e0
//   v0551-cloud-first-load-pending-reload.json               04823be0fcda21a2461f1143c7b83ec3
//   v0551-invitation-landing-empty-browser.json              2b67a6cd275d1eb44ebedd35fc875b49
//   v0551-local-settings-projectprefs-after-cloud-to-local.json  f29fd3223b1c6df3d16b519de8d1a60f
//   v0464-cloud-no-cloudaccountid.json                       1e40f7581346f3265a84f332001fc370
//   v0464-signed-out-stale-acceptance.json                   b67004275c038c1704feb6bb2c446e80
//   v0241-signout-stuck-cloud-mode.json                      5e3f96883d544d345afd0f41251d84bc
//   v0241-cloud-to-local-kept-view.json                      3f8edf6d1feadf13cff5fcf3f46f426a
//   v0551-cloud-signed-out-editing.json                      2f72107eae992b65d9a6482b1c8ea892
// Both phases: the boot phase (run twice: it runs once), then auth's first report where a decision waits. For each:
// nothing is deleted unidentified; signed out, only this browser's own projects are shown; held work is held for its
// own account only. (The legacy verdicts and Cloud-loaded states are in T12-legacy.test.ts.)
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

vi.mock('firebase/firestore', async () => (await import('./acctFake')).firestoreMock())
vi.mock('@/shared/firebase/config', async () => (await import('./acctFake')).configMock())

import { fake } from './acctFake'
import { runBootPhase } from '../lib/boot'
import { decideLegacyStore } from '../lib/decide'
import { readLegacyRecords } from '../lib/legacy'
import { projectStorage, resetPersistTargetForTests, setPersistTarget, settingsStorage } from '../lib/persistTarget'

type Capture = { localStorage: Record<string, string>; sessionStorage?: Record<string, string> }
const capture = (name: string): Capture => JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures', `${name}.json`), 'utf8')) as Capture
const ALICE = 'uid-alice'
const BOB = 'uid-bob'

function put(name: string): Capture {
  const c = capture(name)
  for (const [k, v] of Object.entries(c.localStorage)) localStorage.setItem(k, v)
  for (const [k, v] of Object.entries(c.sessionStorage ?? {})) sessionStorage.setItem(k, v)
  runBootPhase()
  runBootPhase() // the boot phase runs once: a second load changes nothing it recorded
  return c
}
const projectIdsOf = (raw: string | null | undefined): string[] =>
  ((JSON.parse(raw ?? 'null') as { state?: { projects?: { id: string }[] } } | null)?.state?.projects ?? []).map((p) => p.id).sort()
async function shownSignedOut(): Promise<string[]> {
  setPersistTarget('browser')
  const env = await projectStorage.getItem('spert-data')
  return ((env?.state?.projects ?? []) as { id: string }[]).map((p) => p.id).sort()
}
const heldIds = (uid: string): string[] => readLegacyRecords(uid).records.flatMap((r) => projectIdsOf(r.rec.raw)).sort()

/**
 * I1: every project id the capture stored is still in this browser (its own store, or a record held for its account),
 * and every key other than the two stores and the retired mode key is byte for byte as stored.
 */
function nothingDeletedUnidentified(c: Capture, uid: string | null) {
  const before = projectIdsOf(c.localStorage['spert-data'])
  const now = [...projectIdsOf(localStorage.getItem('spert-data')), ...(uid ? heldIds(uid) : [])]
  for (const id of before) expect(now, `project ${id}`).toContain(id)
  for (const [k, v] of Object.entries(c.localStorage)) {
    if (k === 'spert-data' || k === 'spert-settings' || k === 'spert-storage-mode') continue
    expect(localStorage.getItem(k), k).toBe(v)
  }
}

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  fake.reset()
  resetPersistTargetForTests()
})

describe('local-mode states: this browser\'s own, shown signed out, nothing waits for a decision', () => {
  it.each([
    ['v0551-signed-out-local', 'local', null],
    ['v0551-signed-in-local', 'local-signed-in', '1'],
    ['v0464-signed-out-stale-acceptance', 'local-signed-in', '1'], // L-15: a stated false positive of the hint
    ['v0241-cloud-to-local-kept-view', 'local-signed-in', '1'], // W-Q5: a Local switch's old view stays this browser's
  ])('%s: oldMode %s, hint %s; shown signed out as stored; nothing held', async (name, oldMode, hint) => {
    const c = put(name)
    expect([localStorage.getItem('spert_acct:oldMode'), localStorage.getItem('spert_acct:hint'), localStorage.getItem('spert_acct:legacyDecide')])
      .toEqual([oldMode, hint, null])
    expect(localStorage.getItem('spert-data')).toBe(c.localStorage['spert-data'])
    expect(await shownSignedOut()).toEqual(projectIdsOf(c.localStorage['spert-data']))
    expect([heldIds(ALICE), heldIds(BOB)]).toEqual([[], []])
    nothingDeletedUnidentified(c, null)
  })

  it('a stale stored acceptance is never turned into a pending write (K6, L-26)', () => {
    put('v0464-signed-out-stale-acceptance')
    expect(localStorage.getItem('spert_acct:tosPending')).toBeNull()
  })

  it('L-27, L-06: a local-mode settings record holding an account\'s colours is this browser\'s own, read whole and untouched', async () => {
    const c = put('v0551-local-settings-projectprefs-after-cloud-to-local')
    setPersistTarget('browser')
    expect(await settingsStorage.getItem('spert-settings')).toEqual(JSON.parse(c.localStorage['spert-settings']!))
    expect(localStorage.getItem('spert-settings')).toBe(c.localStorage['spert-settings'])
    nothingDeletedUnidentified(c, null)
  })
})

describe('cloud-mode states: unshown and unwritten until auth\'s first report decides (D24 W-Q0, F1, F2)', () => {
  const UNLABELLED = [
    'v0551-cloud-first-load-pending', // cloudAccountId '' (mode-cloud-only)
    'v0464-cloud-no-cloudaccountid', // no cloudAccountId field at all
    'v0241-signout-stuck-cloud-mode', // C-02: the stuck-mode era
    'v0551-invitation-landing-empty-browser', // L-02: an invitation's switch, never signed in
  ]
  const LABELLED = [
    'v0551-cloud-first-load-pending-reload', // cloudAccountId names Alice, the session restoring
    'v0551-cloud-signed-out-editing', // cloudAccountId names Alice, the session gone, edited signed out (C-06)
  ]
  const CLOUD = [...UNLABELLED, ...LABELLED]

  it.each(CLOUD)('%s: before any report, nothing of it is shown and nothing is moved', async (name) => {
    const c = put(name)
    expect(localStorage.getItem('spert_acct:legacyDecide')).toBe('1')
    expect(await shownSignedOut()).toEqual([])
    expect(localStorage.getItem('spert-data')).toBe(c.localStorage['spert-data'] ?? null)
    expect([heldIds(ALICE), heldIds(BOB)]).toEqual([[], []])
  })

  it.each(UNLABELLED)('%s: no user reported → this browser\'s own, shown as v0.55.1 showed it', async (name) => {
    const c = put(name)
    expect(decideLegacyStore(null, 1000)).toBe('browser')
    expect(await shownSignedOut()).toEqual(projectIdsOf(c.localStorage['spert-data']))
    nothingDeletedUnidentified(c, null)
  })

  it.each(LABELLED)('%s: no user reported → that account\'s cache, held for Alice only, never shown signed out (FX3, §3.3)', async (name) => {
    const c = put(name)
    expect(decideLegacyStore(null, 1000)).toBe('held')
    expect([heldIds(ALICE), heldIds(BOB)]).toEqual([projectIdsOf(c.localStorage['spert-data']), []])
    expect(readLegacyRecords(ALICE).records.map((r) => r.rec.origin)).toEqual(['boot'])
    expect(await shownSignedOut()).toEqual([])
    nothingDeletedUnidentified(c, ALICE)
  })

  it.each([
    ['v0551-cloud-first-load-pending', ALICE, ALICE],
    ['v0464-cloud-no-cloudaccountid', ALICE, ALICE],
    ['v0241-signout-stuck-cloud-mode', ALICE, ALICE],
    ['v0551-cloud-first-load-pending-reload', BOB, ALICE], // cloudAccountId names its account, whoever reported
    ['v0551-cloud-signed-out-editing', BOB, ALICE],
  ])('%s: %s reported → held for %s only, never shown signed out', async (name, reported, owner) => {
    const c = put(name)
    expect(decideLegacyStore({ uid: reported }, 1000)).toBe('held')
    const other = owner === ALICE ? BOB : ALICE
    expect([heldIds(owner), heldIds(other)]).toEqual([projectIdsOf(c.localStorage['spert-data']), []])
    expect(await shownSignedOut()).toEqual([])
    nothingDeletedUnidentified(c, owner)
  })

  it('the invitation landing keeps its token for the session to come (sessionStorage untouched)', () => {
    const c = put('v0551-invitation-landing-empty-browser')
    decideLegacyStore(null, 1000)
    expect(sessionStorage.getItem('spert_invite_token')).toBe(c.sessionStorage!['spert_invite_token'])
  })
})
