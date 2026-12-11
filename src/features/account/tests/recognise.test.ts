// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// The recogniser (BUILD-SPEC §6; F3, L-03, C-07) over CAPTURED stores (fixtures/, copied unchanged; synthetic data):
//   v0464-cloud-no-cloudaccountid.json            1e40f7581346f3265a84f332001fc370
//   v0551-mid-upload-migration-ids.json           5799639d6396b53312f617a646fd94e9
//   v0548-failed-upload.json                      dcd0e58ac6632e3b6009073890f8ef79
//   v0548-failed-upload-then-local-edit.json      bdf9a2acbacc5d2be683173a4a7a9592
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

vi.mock('firebase/firestore', async () => (await import('./acctFake')).firestoreMock())
vi.mock('@/shared/firebase/config', async () => (await import('./acctFake')).configMock())

import { serverRows, type TestRows } from './acctFake'
import { runBootPhase } from '../lib/boot'
import { decideLegacyStore } from '../lib/decide'
import { listCandidates, runPerAccountPhase } from '../lib/perAccount'
import { getRecord } from '../lib/records'

type Capture = { localStorage: Record<string, string>; syntheticServerProjects?: Record<string, Record<string, unknown>> }
const ALICE = 'uid-alice'

function adopt(name: string): TestRows {
  const c = JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures', `${name}.json`), 'utf8')) as Capture
  for (const [k, v] of Object.entries(c.localStorage)) localStorage.setItem(k, v)
  runBootPhase()
  return serverRows(Object.entries(structuredClone(c.syntheticServerProjects ?? {})))
}
const store = () => JSON.parse(localStorage.getItem('spert-data')!).state as { projects: { id: string; name: string }[] }
const idOf = (name: string) => store().projects.find((p) => p.name === name)!.id
const view = async (rows: TestRows) =>
  (await listCandidates(ALICE, rows)).candidates.map((c) => [c.name, c.counted, c.mayAlready]).sort()

beforeEach(() => localStorage.clear())

describe('rung (a): the same id', () => {
  it('F3: equal content under ANY readable row (owned or member) is recognised, kept, never counted', async () => {
    // An UNLABELLED cloud-mode store (v0.46.4 wrote no cloudAccountId): no user at the first report, it is this
    // browser's own (W-Q0). A labelled one (v0.55.1's) would be held for its account instead (FX3).
    const rows = adopt('v0464-cloud-no-cloudaccountid')
    decideLegacyStore(null, 5000)
    expect(await view(rows)).toEqual([])
    const shared = [...rows].find(([, r]) => r.owner !== ALICE)![0]
    expect(getRecord(ALICE, 'local', shared)).toMatchObject({ state: 'kept', accountId: shared })
  })

  it('owned and different: "May already be in your account", uncounted; a member row that differs is no rung', async () => {
    const rows = adopt('v0464-cloud-no-cloudaccountid')
    decideLegacyStore(null, 5000)
    for (const row of rows.values()) row.name = `${String(row.name)} (renamed in the account)`
    const owned = [...rows.values()].filter((r) => r.owner === ALICE).length
    const result = await view(rows)
    expect(result.filter(([, counted, may]) => !counted && may)).toHaveLength(owned)
    expect(result.filter(([, counted, may]) => counted && !may)).toHaveLength(rows.size - owned)
  })
})

describe('rung (b): spert-migration-ids, then forgotten after the phase', () => {
  it('the recorded id of an owned equal row is recognised; a recorded id with no row, and an unrecorded project, stay candidates', async () => {
    const rows = adopt('v0551-mid-upload-migration-ids')
    const result = await runPerAccountPhase({ uid: ALICE, rows, settledByRestoreWithHint: false, inviteTokenPresent: false })
    expect(result.candidates.map((c) => [c.name, c.counted]).sort()).toEqual([['Juniper Field Survey', true], ['Quarry Data Pipeline', true]])
    expect(getRecord(ALICE, 'local', idOf('Harbor Lights Redesign'))).toMatchObject({ state: 'kept', accountId: [...rows.keys()][0] })
    expect(localStorage.getItem('spert-migration-ids')).toBeNull()
  })
})

describe('rung (b) alone (the row\'s _originRef is not this dataset\'s: an upload from a dataset that had none)', () => {
  it('equal → recognised; different → "May already be in your account"', async () => {
    const rows = adopt('v0551-mid-upload-migration-ids')
    for (const r of rows.values()) r._originRef = 'a-workspace-id'
    expect(await view(rows)).toEqual([['Juniper Field Survey', true, false], ['Quarry Data Pipeline', true, false]])
    for (const k of Object.keys(localStorage)) if (k.startsWith('spert_acct:upload:')) localStorage.removeItem(k)
    for (const r of rows.values()) r.unitOfMeasure = 'changed in the account'
    expect(await view(rows)).toEqual([['Harbor Lights Redesign', false, true], ['Juniper Field Survey', true, false], ['Quarry Data Pipeline', true, false]])
  })
})

describe('rung (c): createdAt, _originRef and name (v0.54.8\'s re-id\'d copies)', () => {
  it('equal copies are recognised', async () => {
    expect(await view(adopt('v0548-failed-upload'))).toEqual([])
  })

  it('a copy edited here since is "May already be in your account", uncounted', async () => {
    expect(await view(adopt('v0548-failed-upload-then-local-edit'))).toEqual([['Harbor Lights Redesign', false, true]])
  })

  it('runs at EVERY listing, so a moved project an old tab writes back is found again (C-07)', async () => {
    const rows = adopt('v0548-failed-upload')
    await listCandidates(ALICE, serverRows()) // before the rows hold it: candidates
    for (const k of Object.keys(localStorage)) if (k.startsWith('spert_acct:upload:')) localStorage.removeItem(k)
    expect(await view(rows)).toEqual([])
  })
})

describe('rung (c) needs all three: createdAt, _originRef and name', () => {
  it('a row differing in any one of them is no rung (the project is a counted candidate)', async () => {
    const base = { owner: ALICE, members: {}, name: 'Twin', unitOfMeasure: 'points', createdAt: 'C1', _originRef: 'origin-1', sprints: [] }
    const browser = [{ id: 'b1', name: 'Twin', unitOfMeasure: 'points', createdAt: 'C1' }]
    localStorage.setItem('spert-data', JSON.stringify({ state: { projects: browser, sprints: [], _originRef: 'origin-1', _changeLog: [], cloudAccountId: '' }, version: 0 }))
    for (const change of [{ createdAt: 'C2' }, { _originRef: 'other' }, { name: 'Twin 2' }]) {
      for (const k of Object.keys(localStorage)) if (k.startsWith('spert_acct:upload:')) localStorage.removeItem(k)
      expect(await view(serverRows([['acct-x', { ...base, ...change }]]))).toEqual([['Twin', true, false]])
    }
    expect(await view(serverRows([['acct-x', base]]))).toEqual([])
  })
})
