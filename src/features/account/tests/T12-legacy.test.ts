// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// T12, the per-account half (BUILD-SPEC §5, §6; D24 W-Q1, W-Q2; F3; L2-05), over storage CAPTURED from the releases
// that wrote it (fixtures/, copied unchanged from acct26-evidence/Pilot-ACCT-FC/capture/out; synthetic data only):
//   v0551-cloud-loaded.json                       e089871513b88f30dc5afe4639c4ebdb
//   v0551-cloud-signed-out-editing.json           2f72107eae992b65d9a6482b1c8ea892
//   v0551-cloud-cache-account-lacks-project.json  c9aaea10c729c589e1e57bfc50b44946
//   v0551-cloud-settings-export-attribution.json  8ffe2af455c5f9db89810d9048d41382
//   v0551-cloudaccountid-only.json                893c5213d4695313b7cd24438893eeef
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

vi.mock('firebase/firestore', async () => (await import('./acctFake')).firestoreMock())
vi.mock('@/shared/firebase/config', async () => (await import('./acctFake')).configMock())

import { SETTINGS, fake, lsEntries, serverRows, type TestRows } from './acctFake'
import { runBootPhase } from '../lib/boot'
import { decideLegacyStore } from '../lib/decide'
import { consumeLegacySettings, identifyLegacy } from '../lib/legacy'
import { listCandidates } from '../lib/perAccount'
import { fillHeldAttribution } from '../lib/settle'
import { projectStorage, resetPersistTargetForTests, setPersistTarget } from '../lib/persistTarget'

type Capture = { localStorage: Record<string, string>; syntheticServerProjects: Record<string, Record<string, unknown>> }
const load = (name: string): Capture => JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures', `${name}.json`), 'utf8')) as Capture
const ALICE = 'uid-alice'

/** Puts a capture's storage in this page, runs the boot phase, and returns the account's rows as the capture's server held them. */
function adopt(name: string): TestRows {
  const c = load(name)
  for (const [k, v] of Object.entries(c.localStorage)) localStorage.setItem(k, v)
  runBootPhase()
  return serverRows(Object.entries(structuredClone(c.syntheticServerProjects)))
}
const names = (items: { name: string }[]) => items.map((i) => i.name).sort()
const legacyKeys = (uid = ALICE) => Object.keys(localStorage).filter((k) => k.startsWith(`spert_acct:legacy:${uid}:`))
const cacheState = (raw: string) => JSON.parse(raw).state as { projects: { id: string; name: string }[]; sprints: { id: string; projectId: string; updatedAt: string }[] }

beforeEach(() => {
  localStorage.clear()
  fake.reset()
  resetPersistTargetForTests()
})

describe('every legacy verdict, against the captured stores', () => {
  it('equal: every cached row of v0.55.1\'s loaded account view is identified and dropped; the record goes once its settings are consumed', () => {
    const rows = adopt('v0551-cloud-loaded')
    expect(decideLegacyStore({ uid: ALICE }, 5000)).toBe('held')
    expect(identifyLegacy(ALICE, rows).kept).toEqual([])
    expect(legacyKeys()).toHaveLength(1) // its settings wait for W-Q2
    consumeLegacySettings(ALICE)
    expect(legacyKeys()).toEqual([])
  })

  it('absent: a create that never landed is kept, counted, "Saved here while you were signed in"', async () => {
    const rows = adopt('v0551-cloud-cache-account-lacks-project')
    decideLegacyStore({ uid: ALICE }, 5000)
    const kept = identifyLegacy(ALICE, rows).kept
    expect(kept.map((k) => [k.name, k.label])).toEqual([['Offline Create Never Landed', 'absent']])
    const l = await listCandidates(ALICE, rows)
    expect(l.candidates.map((c) => [c.src, c.name, c.counted])).toEqual([['legacy', 'Offline Create Never Landed', true]])
  })

  it('differs WITH evidence (sprint-edit-only: a cached sprint edited later) is kept, W-3; the signed-out create is absent', () => {
    const rows = adopt('v0551-cloud-signed-out-editing')
    decideLegacyStore({ uid: ALICE }, 5000)
    const kept = identifyLegacy(ALICE, rows).kept
    expect(kept.map((k) => [k.name, k.label]).sort()).toEqual([['Made While Signed Out', 'absent'], ['Orchard Mobile App', 'differs']])
  })

  it('differs WITHOUT evidence (the account row edited later than the cache) is dropped, as v0.55.1 does', () => {
    const rows = adopt('v0551-cloud-signed-out-editing')
    decideLegacyStore({ uid: ALICE }, 5000)
    for (const row of rows.values()) {
      for (const s of row.sprints as { updatedAt: string }[]) s.updatedAt = '2027-01-01T00:00:00.000Z'
      row.updatedAt = '2027-01-01T00:00:00.000Z'
    }
    expect(names(identifyLegacy(ALICE, rows).kept)).toEqual(['Made While Signed Out'])
  })

  it('sprint-delete-only (the cache lacks a sprint the account has) is no evidence: dropped', () => {
    const rows = adopt('v0551-cloud-loaded')
    const st = cacheState(localStorage.getItem('spert-data')!)
    const victim = st.sprints[0]
    localStorage.setItem('spert-data', JSON.stringify({ ...JSON.parse(localStorage.getItem('spert-data')!), state: { ...JSON.parse(localStorage.getItem('spert-data')!).state, sprints: st.sprints.slice(1) } }))
    decideLegacyStore({ uid: ALICE }, 5000)
    expect(rows.has(victim.projectId)).toBe(true)
    expect(identifyLegacy(ALICE, rows).kept).toEqual([])
  })

  it('a sprint the account lacks is evidence even with no time on it', () => {
    const rows = adopt('v0551-cloud-loaded')
    const st = JSON.parse(localStorage.getItem('spert-data')!)
    const p = st.state.projects[0]
    st.state.sprints.push({ id: 'new-sprint', projectId: p.id, sprintNumber: 9, doneValue: 1 })
    localStorage.setItem('spert-data', JSON.stringify(st))
    decideLegacyStore({ uid: ALICE }, 5000)
    expect(identifyLegacy(ALICE, rows).kept.map((k) => [k.id, k.label])).toEqual([[p.id, 'differs']])
  })

  it('the project\'s own updatedAt later than the account row\'s is evidence; a missing one is not', () => {
    const rows = adopt('v0551-cloud-loaded')
    const st = JSON.parse(localStorage.getItem('spert-data')!)
    const [a, b] = st.state.projects
    st.state.projects[0] = { ...a, name: `${a.name} (renamed here)`, updatedAt: '2027-02-01T00:00:00.000Z' }
    st.state.projects[1] = { ...b, name: `${b.name} (renamed here)`, updatedAt: undefined }
    localStorage.setItem('spert-data', JSON.stringify(st))
    decideLegacyStore({ uid: ALICE }, 5000)
    expect(identifyLegacy(ALICE, rows).kept.map((k) => [k.id, k.label])).toEqual([[a.id, 'differs']])
  })

  it('unreadable: a record that cannot be parsed, and a row with no id, are neither listed nor counted, and stay', async () => {
    localStorage.setItem(`spert_acct:legacy:${ALICE}:1`, '{not json')
    localStorage.setItem(`spert_acct:legacy:${ALICE}:2`, JSON.stringify({ origin: 'later', at: 2, raw: JSON.stringify({ state: { projects: [{ name: 'no id' }], sprints: [] } }) }))
    const l = await listCandidates(ALICE, serverRows())
    expect([l.candidates, l.unreadable]).toEqual([[], 2])
    expect(legacyKeys()).toHaveLength(2)
  })
})

describe('one row per id across records (L2-05), and whose records they are', () => {
  it('two records holding one project: listed once, the latest record\'s copy', () => {
    const raw = (name: string) => JSON.stringify({ state: { projects: [{ id: 'p1', name, unitOfMeasure: 'pts', createdAt: 'c' }], sprints: [] } })
    localStorage.setItem(`spert_acct:legacy:${ALICE}:10`, JSON.stringify({ origin: 'later', at: 10, raw: raw('Older copy') }))
    localStorage.setItem(`spert_acct:legacy:${ALICE}:20`, JSON.stringify({ origin: 'later', at: 20, raw: raw('Newer copy') }))
    expect(identifyLegacy(ALICE, serverRows()).kept.map((k) => k.name)).toEqual(['Newer copy'])
  })

  it('origin \'later\' (an old tab\'s write) never becomes this browser\'s own, and is identified only against its own uid', async () => {
    const c = load('v0551-cloudaccountid-only')
    for (const [k, v] of Object.entries(c.localStorage)) localStorage.setItem(k, v)
    runBootPhase()
    setPersistTarget('browser')
    const shown = await projectStorage.getItem('spert-data')
    expect(shown?.state.projects).toEqual([])
    expect(lsEntries('spert_acct:legacy:').map(([k, v]) => [k.split(':')[2], (v as { origin: string }).origin])).toEqual([[ALICE, 'later']])
    expect((await listCandidates('uid-bob', serverRows())).candidates).toEqual([])
    expect((await listCandidates(ALICE, serverRows())).candidates.length).toBeGreaterThan(0)
  })

  it('a labelled store is its account\'s whatever the first report (FX3): no user → held for Alice; Bob → held for Alice; Bob never sees it', async () => {
    for (const report of [null, { uid: 'uid-bob' }]) {
      localStorage.clear()
      adopt('v0551-cloud-cache-account-lacks-project') // cloudAccountId names Alice
      expect(decideLegacyStore(report, 5000)).toBe('held')
      expect(lsEntries('spert_acct:legacy:').map(([k, v]) => [k.split(':')[2], (v as { origin: string }).origin])).toEqual([[ALICE, 'boot']])
      setPersistTarget('browser')
      expect((await projectStorage.getItem('spert-data'))?.state.projects).toEqual([])
      expect((await listCandidates('uid-bob', serverRows())).candidates).toEqual([])
      expect((await listCandidates(ALICE, serverRows())).candidates.map((c) => c.src)).toContain('legacy')
    }
  })
})

describe('W-Q2: the held Export Attribution fills an EMPTY account value, never replaces', () => {
  it('fills each empty field from the person\'s own old cloud-mode store, then the record keeps only held rows\' colours', async () => {
    adopt('v0551-cloud-settings-export-attribution')
    decideLegacyStore({ uid: ALICE }, 5000)
    fake.docs.set(`${SETTINGS}/${ALICE}`, { exportId: 'ACCOUNT-ID' })
    expect(await fillHeldAttribution(ALICE)).toBe('done')
    const doc = fake.docs.get(`${SETTINGS}/${ALICE}`) as Record<string, unknown>
    const held = JSON.parse(load('v0551-cloud-settings-export-attribution').localStorage['spert-settings']).state
    expect(held.exportName).not.toBe('')
    expect(doc).toEqual({ exportId: 'ACCOUNT-ID', exportName: held.exportName })
    for (const [, v] of lsEntries('spert_acct:legacy:')) expect((v as { settingsRaw?: string }).settingsRaw ?? '').not.toContain(held.exportName)
  })

  it('a read that cannot finish consumes nothing (the next settle tries again)', async () => {
    adopt('v0551-cloud-settings-export-attribution')
    decideLegacyStore({ uid: ALICE }, 5000)
    fake.state.offline = true
    expect(await fillHeldAttribution(ALICE)).toBe('retry')
    expect(lsEntries('spert_acct:legacy:').some(([, v]) => (v as { settingsRaw?: string }).settingsRaw?.includes('exportName'))).toBe(true)
  })
})
