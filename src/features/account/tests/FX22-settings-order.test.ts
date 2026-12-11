// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// FX22 (Orch-ACCT-3): the account's settings never become the browser's. `decide.ts` `holdForItsAccount` labels an
// unlabelled store, records the store with the settings, keeps only the per-device settings, and only then empties
// `spert-data` (the step after which it reads as unlabelled). A stop is injected after EVERY write of the decision (the
// quota model's snapshots, FX14's harness): a reload whose first report is null never shows the account's settings, or
// its projects, signed out, and nothing is lost. The same for the move made one project at a time (FX14), and for a
// labelled and an unlabelled store. Synthetic data only.
import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest'

vi.mock('firebase/firestore', async () => (await import('./acctFake')).firestoreMock())
vi.mock('@/shared/firebase/config', async () => (await import('./acctFake')).configMock())

import { QuotaStorage } from './quotaStorage'
import { decideLegacyStore } from '../lib/decide'
import { heldAttribution, readLegacyItem, readLegacyRecords } from '../lib/legacy'
import { PER_DEVICE_SETTINGS, projectStorage, resetPersistTargetForTests, setPersistTarget, settingsStorage } from '../lib/persistTarget'

const X = 'uid-X'
const mem = new QuotaStorage()
vi.stubGlobal('localStorage', mem)
afterAll(() => { vi.unstubAllGlobals() })

type P = { id: string; name: string; updatedAt: string; notes: string }
const proj = (id: string, pad: number): P => ({ id, name: `Project ${id}`, updatedAt: '2026-02-01T00:00:00.000Z', notes: 'n'.repeat(pad) })
const spr = (id: string, projectId: string) => ({ id, projectId, sprintNumber: 1, doneValue: 8, updatedAt: '2026-02-01T00:00:00.000Z' })
const PROJECTS = [proj('p1', 40), proj('p2', 1200), proj('p3', 60)]
const SPRINTS = PROJECTS.map((p) => spr(`${p.id}-s1`, p.id))
const store = (label: string) => JSON.stringify({
  state: { projects: PROJECTS, sprints: SPRINTS, _originRef: 'o-1', _changeLog: [{ op: 'add', entity: 'project', id: 'p1', t: 1 }], cloudAccountId: label },
  version: 0,
})
const SETTINGS = JSON.stringify({ state: { suppressLocalStorageWarning: true, trialCount: 5000, exportName: 'Ana', projectPrefs: { p1: { color: 'teal' }, p3: { archived: true } } }, version: 0 })

function awaiting(label: string): void {
  mem.load({ 'spert-storage-mode': 'cloud', 'spert_acct:legacyDecide': '1', 'spert-settings': SETTINGS, 'spert-data': store(label) })
}

/** The storage limit at which the copy is refused by one character: the decision moves the store one project at a time. */
function justUnderCopy(label: string): number {
  const copy = JSON.stringify({ origin: 'boot', at: 1000, raw: store(X), settingsRaw: SETTINGS, live: true })
  return mem.used() + (store(X).length - store(label).length) + `spert_acct:legacy:${X}:1000`.length + copy.length - 1
}

/** What a signed-out page reads: the browser settings and the browser's projects. */
function signedOutPage(): { settings: Record<string, unknown>; projects: unknown[] } {
  resetPersistTargetForTests()
  setPersistTarget('browser')
  const settings = (settingsStorage.getItem('spert-settings') as { state?: Record<string, unknown> } | null)?.state ?? {}
  const projects = (projectStorage.getItem('spert-data') as { state: { projects: unknown[] } }).state.projects
  return { settings, projects }
}

/** Nothing lost: every row with its sprints and tile colour or archive, and the account's settings in a record. */
function nothingLost(): void {
  for (const p of PROJECTS) {
    const row = readLegacyItem(X, p.id)
    expect(row?.project).toEqual(p)
    expect(row?.sprints).toEqual(SPRINTS.filter((s) => s.projectId === p.id))
  }
  expect([readLegacyItem(X, 'p1')?.pref, readLegacyItem(X, 'p3')?.pref]).toEqual([{ color: 'teal' }, { archived: true }])
  // The account's settings are in a record (W-Q2 fills the attribution from it only if the decision was live: FX18).
  const kept = readLegacyRecords(X).records.map((r) => r.rec.settingsRaw && (JSON.parse(r.rec.settingsRaw) as { state: object }).state)
  expect(kept).toContainEqual(JSON.parse(SETTINGS).state)
}

beforeEach(() => {
  mem.load({})
  resetPersistTargetForTests()
  vi.restoreAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('FX22: a stop after every write of the decision, then a reload whose first report is null', () => {
  for (const [path, label] of [['the copy', ''], ['the copy', X], ['one project at a time', ''], ['one project at a time', X]] as const) {
    it(`${path}, ${label === '' ? 'an unlabelled store' : 'a labelled store'}: never the account's settings or projects signed out; nothing lost`, () => {
      awaiting(label)
      if (path === 'one project at a time') mem.limit = justUnderCopy(label)
      const quota = mem.limit
      expect(decideLegacyStore({ uid: X }, 1000)).toBe('held')
      expect(heldAttribution(X).exportName).toBe('Ana') // decided live (FX18), unstopped
      const snaps = mem.snaps
      expect(snaps.length).toBeGreaterThanOrEqual(path === 'the copy' ? 3 : PROJECTS.length * 2)
      for (const snap of snaps) {
        mem.load(snap)
        mem.limit = quota
        resetPersistTargetForTests()
        // X signed out while the page was closed: the reload's first report is null.
        expect(decideLegacyStore(null, 2000)).not.toBe('retry')
        const page = signedOutPage()
        expect(Object.keys(page.settings).filter((k) => !(PER_DEVICE_SETTINGS as readonly string[]).includes(k))).toEqual([])
        expect(page.settings.suppressLocalStorageWarning).toBe(true) // the per-device field stays this browser's
        expect(page.projects).toEqual([])
        nothingLost()
      }
    })
  }
})

describe('FX22: the order itself', () => {
  it('the settings are per-device before spert-data is first written unlabelled and empty', () => {
    awaiting('')
    expect(decideLegacyStore({ uid: X }, 1000)).toBe('held')
    const unlabelledAt = mem.snaps.findIndex((s, i) => i > 0 && mem.writes[i] === 'spert-data' && (JSON.parse(s.get('spert-data')!) as { state: { cloudAccountId: string } }).state.cloudAccountId === '')
    const strippedAt = mem.snaps.findIndex((s) => !('trialCount' in (JSON.parse(s.get('spert-settings')!) as { state: object }).state))
    // The label is the first write; the store holds X's label at every write before the empty store.
    expect([mem.writes[0], strippedAt > 0, unlabelledAt > strippedAt]).toEqual(['spert-data', true, true])
  })

  it('control: decided with no user for an unlabelled store, the store and its settings are this browser\'s own (W-Q0)', () => {
    awaiting('')
    expect(decideLegacyStore(null, 1000)).toBe('browser')
    const page = signedOutPage()
    expect([page.settings.trialCount, page.projects.length]).toEqual([5000, PROJECTS.length])
  })
})
