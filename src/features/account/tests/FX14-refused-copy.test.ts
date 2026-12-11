// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// FX14 (design D, Orch-ACCT-3; C-12 case 2): when storage refuses the copy of an account's store, the store is moved
// into its account's records one project at a time, so a step needs room for about one project, not for the whole store.
// Residual (as `chunkedMove.ts` states it): the first write needs room for the store's other fields and the settings as
// well as its project, and each moved project grows storage by its escaping once it has left the store; too little room
// for a step stops the move where it is, and the store stays held, the page waiting signed out (v0.55.1's own full
// state). Over a quota model (`quotaStorage.ts`: a write is refused by the total it would reach, never by its key).
// Synthetic data only.
import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest'

vi.mock('firebase/firestore', async () => (await import('./acctFake')).firestoreMock())
vi.mock('@/shared/firebase/config', async () => (await import('./acctFake')).configMock())

import { serverRows } from './acctFake'
import { QuotaStorage } from './quotaStorage'
import { decideLegacyStore } from '../lib/decide'
import { heldAttribution, identifyLegacy, readLegacyItem } from '../lib/legacy'
import { moveInChunks } from '../lib/chunkedMove'
import { browserProjectsUnread, projectStorage, resetPersistTargetForTests, setPersistTarget } from '../lib/persistTarget'

const X = 'uid-X'
const mem = new QuotaStorage()
vi.stubGlobal('localStorage', mem)
afterAll(() => { vi.unstubAllGlobals() })

type P = { id: string; name: string; updatedAt: string; notes: string }
const proj = (id: string, pad: number): P => ({ id, name: `Project ${id}`, updatedAt: '2026-02-01T00:00:00.000Z', notes: 'n'.repeat(pad) })
const spr = (id: string, projectId: string) => ({ id, projectId, sprintNumber: 1, doneValue: 8, updatedAt: '2026-02-01T00:00:00.000Z' })
// p2 is the largest by far; the others are small, so the room the move needs is about one project (p2's).
const PROJECTS = [proj('p1', 40), proj('p2', 1200), proj('p3', 60), proj('p4', 20)]
const SPRINTS = PROJECTS.flatMap((p) => [spr(`${p.id}-s1`, p.id), spr(`${p.id}-s2`, p.id)])
const state = (label: string, projects: P[] = PROJECTS) => ({
  projects, sprints: SPRINTS.filter((s) => projects.some((p) => p.id === s.projectId)),
  _originRef: 'o-1', _changeLog: [{ op: 'add', entity: 'project', id: 'p1', t: 1 }], cloudAccountId: label,
})
const store = (label: string, projects?: P[]) => JSON.stringify({ state: state(label, projects), version: 0 })
const SETTINGS = JSON.stringify({ state: { suppressLocalStorageWarning: true, trialCount: 5000, exportName: 'Ana', projectPrefs: { p1: { color: 'teal' }, p3: { archived: true } } }, version: 0 })

const recordKeys = () => [...mem.m.keys()].filter((k) => k.startsWith(`spert_acct:legacy:${X}:`))
const records = () => recordKeys().map((k) => JSON.parse(mem.getItem(k)!) as { origin: string; raw: string; settingsRaw?: string; live?: boolean })
const dataState = () => (JSON.parse(mem.getItem('spert-data')!) as { state: ReturnType<typeof state> }).state
const dataWrites = () => mem.writes.filter((k) => k === 'spert-data').length

/** One row per id, each the original (or `edited`), with its sprints. */
function expectRows(edited: Record<string, P> = {}): void {
  for (const p of PROJECTS) {
    const row = readLegacyItem(X, p.id)
    expect(row?.project).toEqual(edited[p.id] ?? p)
    expect(row?.sprints).toEqual(SPRINTS.filter((s) => s.projectId === p.id))
  }
}

/** Every project and sprint is in the store or a record of X's, in a snapshot of the whole storage. */
function nothingInNeither(snap: Map<string, string>): void {
  const where = new Set<string>()
  const add = (raw: string | undefined) => {
    const st = raw ? (JSON.parse(raw) as { state?: { projects?: P[]; sprints?: { id: string }[] } }).state : undefined
    for (const p of st?.projects ?? []) where.add(p.id)
    for (const s of st?.sprints ?? []) where.add(s.id)
  }
  add(snap.get('spert-data'))
  for (const [k, v] of snap) if (k.startsWith(`spert_acct:legacy:${X}:`)) add((JSON.parse(v) as { raw: string }).raw)
  for (const id of [...PROJECTS.map((p) => p.id), ...SPRINTS.map((s) => s.id)]) expect(where.has(id)).toBe(true)
}

/** The storage limit at which the copy is refused by one character: just under "the store twice". */
function justUnderCopy(settingsRaw: string | undefined, live: boolean): number {
  const raw = mem.getItem('spert-data')!
  const copy = JSON.stringify({ origin: settingsRaw ? 'boot' : 'later', at: 1000, raw, ...(settingsRaw ? { settingsRaw } : {}), live })
  return mem.used() + `spert_acct:legacy:${X}:1000`.length + copy.length - 1
}

function awaiting(label: string): void {
  mem.load({ 'spert-storage-mode': 'cloud', 'spert_acct:legacyDecide': '1', 'spert-settings': SETTINGS, 'spert-data': store(label) })
}

beforeEach(() => {
  mem.load({})
  resetPersistTargetForTests()
  vi.restoreAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('the quota model', () => {
  it('refuses a write by the total it would reach, never by its key; a smaller value in place always fits', () => {
    mem.setItem('a', 'x'.repeat(10))
    mem.limit = mem.used()
    expect(() => mem.setItem('b', 'y')).toThrow(/quota/)
    expect(() => mem.setItem('a', 'x'.repeat(11))).toThrow(/quota/)
    mem.setItem('a', 'x'.repeat(4))
    mem.setItem('b', 'y'.repeat(5))
    expect([mem.getItem('a'), mem.getItem('b'), mem.used()]).toEqual(['xxxx', 'yyyyy', 11])
  })
})

describe('the normal path is untouched: with room, one copy and one rewrite', () => {
  it('the decision: one record holding the store byte for byte, spert-data written once, live', () => {
    awaiting(X)
    expect(decideLegacyStore({ uid: X }, 1000)).toBe('held')
    expect(records().map((r) => [r.origin, r.raw === store(X), r.settingsRaw === SETTINGS, r.live])).toEqual([['boot', true, true, true]])
    expect(recordKeys()).toEqual([`spert_acct:legacy:${X}:1000`])
    expect(dataWrites()).toBe(1)
  })

  it('the router: one record, spert-data written once, live false', () => {
    mem.load({ 'spert-data': store(X) })
    setPersistTarget('browser')
    projectStorage.getItem('spert-data')
    expect(records().map((r) => [r.origin, r.raw === store(X), r.live])).toEqual([['later', true, false]])
    expect(dataWrites()).toBe(1)
  })
})

describe('F4 (M-05): the normal path with an unlabelled store', () => {
  it('decided for X with room: held; the record holds every project, sprint and setting; spert-data empty; spert-settings per-device only', () => {
    awaiting('')
    expect(decideLegacyStore({ uid: X }, 1000)).toBe('held')
    expect(recordKeys()).toEqual([`spert_acct:legacy:${X}:1000`])
    const [rec] = records()
    const held = (JSON.parse(rec!.raw) as { state: ReturnType<typeof state> }).state
    expect([rec!.origin, rec!.live, rec!.settingsRaw === SETTINGS]).toEqual(['boot', true, true])
    expect([held.projects, held.sprints, held._originRef, held._changeLog]).toEqual([PROJECTS, SPRINTS, 'o-1', state('')._changeLog])
    expectRows()
    expect(readLegacyItem(X, 'p1')?.pref).toEqual({ color: 'teal' })
    expect(readLegacyItem(X, 'p3')?.pref).toEqual({ archived: true })
    expect(heldAttribution(X)).toEqual({ exportName: 'Ana', exportId: '' })
    expect(dataState()).toEqual({ projects: [], sprints: [], _originRef: 'o-1', _changeLog: [], cloudAccountId: '' })
    expect([mem.getItem('spert_acct:legacyDecide'), JSON.parse(mem.getItem('spert-settings')!).state]).toEqual([null, { suppressLocalStorageWarning: true }])
  })
})

describe('the copy refused: moved one project at a time', () => {
  it('the decision, the limit just under the store twice: held, every row, its tile colour and archive, live; the page usable signed out', () => {
    awaiting(X)
    mem.limit = justUnderCopy(SETTINGS, true)
    expect(decideLegacyStore({ uid: X }, 1000)).toBe('held')
    expectRows()
    expect(readLegacyItem(X, 'p1')?.pref).toEqual({ color: 'teal' })
    expect(readLegacyItem(X, 'p3')?.pref).toEqual({ archived: true })
    expect(records().every((r) => r.origin === 'boot' && r.live === true && r.settingsRaw === SETTINGS)).toBe(true)
    expect(dataState()).toEqual({ projects: [], sprints: [], _originRef: 'o-1', _changeLog: [], cloudAccountId: '' })
    expect(dataWrites()).toBeGreaterThan(1) // the chunked path, not the copy
    expect([mem.getItem('spert_acct:legacyDecide'), JSON.parse(mem.getItem('spert-settings')!).state]).toEqual([null, { suppressLocalStorageWarning: true }])
    setPersistTarget('browser')
    expect((projectStorage.getItem('spert-data') as { state: { projects: unknown[] } }).state.projects).toEqual([])
    expect(browserProjectsUnread()).toBe(false)
  })

  it('the router, the same limit: not held, the page writes its own projects; every record live false', () => {
    mem.load({ 'spert-data': store(X) })
    mem.limit = justUnderCopy(undefined, false)
    setPersistTarget('browser')
    expect((projectStorage.getItem('spert-data') as { state: { projects: unknown[] } }).state.projects).toEqual([])
    expect(browserProjectsUnread()).toBe(false)
    expectRows()
    expect(records().every((r) => r.origin === 'later' && r.live === false)).toBe(true)
    projectStorage.setItem('spert-data', { state: { ...state(''), projects: [proj('mine', 1)], sprints: [] }, version: 0 })
    expect(dataState().projects.map((p) => p.id)).toEqual(['mine'])
  })

  it('a report naming someone else: live false on every record', () => {
    awaiting(X)
    mem.limit = justUnderCopy(SETTINGS, false)
    expect(decideLegacyStore({ uid: 'uid-Y' }, 1000)).toBe('held')
    expect(records().length).toBeGreaterThan(0)
    expect(records().every((r) => r.live === false)).toBe(true)
  })

  it('the limit just above the largest project: still moved; one character less is the residual, nothing lost, and it resumes', () => {
    awaiting(X)
    const empty = JSON.stringify({ origin: 'boot', at: 1000, raw: JSON.stringify({ state: { ...state(X), projects: [], sprints: [] }, version: 0 }), settingsRaw: SETTINGS, live: true })
    const p2 = JSON.stringify(JSON.stringify([PROJECTS[1], ...SPRINTS.filter((s) => s.projectId === 'p2')]))
    const room = `spert_acct:legacy:${X}:1000:1`.length + empty.length + p2.length
    const limit = mem.used() + room
    expect(limit).toBeLessThan(justUnderCopy(SETTINGS, true)) // the copy is refused here
    mem.limit = limit
    expect(decideLegacyStore({ uid: X }, 1000)).toBe('held')
    expectRows()

    awaiting(X)
    mem.limit = limit - 64
    expect(decideLegacyStore({ uid: X }, 1000)).toBe('retry')
    for (const snap of [...mem.snaps, mem.m]) nothingInNeither(snap)
    expect(mem.getItem('spert_acct:legacyDecide')).toBe('1')
    mem.limit = Infinity
    expect(decideLegacyStore(null, 2000)).toBe('held')
    expectRows()
  })
})

describe('R3, the reload hole: an unlabelled store decided for X is labelled first', () => {
  it('room for the label only: retry; the reload\'s null report still holds it for X, never this browser\'s own', () => {
    awaiting('')
    mem.limit = mem.used() + X.length
    expect(decideLegacyStore({ uid: X }, 1000)).toBe('retry')
    resetPersistTargetForTests() // X signs out; the page reloads
    // The hole at 6133eea: the store was left unlabelled, this null report decided it 'browser', and X's projects showed.
    expect(decideLegacyStore(null, 2000)).not.toBe('browser')
    setPersistTarget('browser')
    expect((projectStorage.getItem('spert-data') as { state: { projects: unknown[] } }).state.projects).toEqual([])
    expect(dataState()).toEqual(state(X)) // only the label changed
    mem.limit = Infinity
    expect(decideLegacyStore(null, 3000)).toBe('held')
    expectRows()
    expect(records().every((r) => r.live === false)).toBe(true) // decided at a null report
  })
})

describe('a stop after every step of the move: nothing in neither place, and the move resumes', () => {
  for (const path of ['decision', 'router'] as const) {
    it(`${path}: every write of the run, stopped there, then the next load`, () => {
      const begin = () => {
        if (path === 'decision') {
          awaiting('')
          mem.limit = justUnderCopy(SETTINGS, true)
        } else {
          mem.load({ 'spert-data': store(X) })
          mem.limit = justUnderCopy(undefined, false)
        }
      }
      const run = (report: { uid: string } | null) => {
        resetPersistTargetForTests()
        if (path === 'decision') return decideLegacyStore(report, 1000) // the same millisecond: keys must not collide
        setPersistTarget('browser')
        projectStorage.getItem('spert-data')
        return browserProjectsUnread() ? 'retry' : 'held'
      }
      begin()
      const quota = mem.limit // the browser's quota: the same at every load
      expect(run({ uid: X })).toBe('held')
      const snaps = mem.snaps
      expect(snaps.length).toBeGreaterThan(PROJECTS.length * 2)
      for (const snap of snaps) {
        nothingInNeither(snap)
        mem.load(snap)
        mem.limit = quota
        const labelled = (JSON.parse(snap.get('spert-data')!) as { state: { cloudAccountId: string } }).state.cloudAccountId === X
        // A reload: the decision's first report is null while the store is labelled (R3), X's once it is emptied.
        expect(run(labelled ? null : { uid: X })).not.toBe('retry')
        expectRows()
        expect(dataState().projects).toEqual([])
      }
    })
  }
})

describe('an open v0.55.1 tab writes its whole store back mid-move', () => {
  const edited = { ...PROJECTS[0]!, name: 'Edited in the old tab', updatedAt: '2026-03-01T00:00:00.000Z' }
  // Its edit appended to its change log too, as v0.55.1 does.
  const log = [...state(X)._changeLog, { op: 'update', entity: 'project', id: 'p1', t: 2 }]
  const oldTab = () => JSON.stringify({ state: { ...state(X), projects: [edited, ...PROJECTS.slice(1)], _changeLog: log }, version: 0 })

  it('within one move: it converges, one row per id, the edited project its own kept row', () => {
    awaiting(X)
    mem.limit = justUnderCopy(SETTINGS, true)
    let n = 0
    mem.onWrite = (k) => {
      if (k === 'spert-data' && ++n === 3) mem.m.set('spert-data', oldTab())
    }
    expect(decideLegacyStore({ uid: X }, 1000)).toBe('held')
    expectRows({ p1: edited })
    const rows = serverRows(PROJECTS.map((p) => [p.id, { ...p, sprints: SPRINTS.filter((s) => s.projectId === p.id) }] as const))
    expect(identifyLegacy(X, rows).kept.map((r) => [r.id, r.label])).toEqual([['p1', 'differs']])
  })

  it('between a stop and the next load: a second record (its change log is newer), two copies of p1, one row, the edited one', () => {
    awaiting(X)
    mem.limit = justUnderCopy(SETTINGS, true)
    decideLegacyStore({ uid: X }, 1000)
    const stopped = mem.snaps.find((s) => !(JSON.parse(s.get('spert-data')!) as { state: { projects: P[] } }).state.projects.some((p) => p.id === 'p1'))!
    mem.load(stopped)
    mem.m.set('spert-data', oldTab())
    mem.limit = justUnderCopy(SETTINGS, true)
    expect(decideLegacyStore(null, 1000)).toBe('held')
    expectRows({ p1: edited })
    expect(records().flatMap((r) => (JSON.parse(r.raw) as { state: { projects: P[] } }).state.projects).filter((p) => p.id === 'p1')).toHaveLength(2)
    expect(recordKeys().sort()).toEqual([`spert_acct:legacy:${X}:1000:1`, `spert_acct:legacy:${X}:1000:2`])
    expect(readLegacyItem(X, 'p1')?.changeLog).toEqual(log)
  })
})

describe('record keys: two moves in one millisecond keep both records', () => {
  it('a second store moved for X in the same millisecond does not replace the first one\'s record', () => {
    mem.load({ 'spert-data': store(X, PROJECTS.slice(0, 2)) })
    mem.limit = justUnderCopy(undefined, false)
    setPersistTarget('browser')
    vi.spyOn(Date, 'now').mockReturnValue(1000)
    projectStorage.getItem('spert-data')
    mem.limit = Infinity
    mem.setItem('spert-data', JSON.stringify({ state: { ...state(X, PROJECTS.slice(2)), _changeLog: [] }, version: 0 }))
    mem.limit = justUnderCopy(undefined, false)
    projectStorage.getItem('spert-data')
    expect(recordKeys().sort()).toEqual([`spert_acct:legacy:${X}:1000:1`, `spert_acct:legacy:${X}:1000:2`])
    expectRows()
  })
})

describe('a store that lies (accepts a write and keeps nothing): the read-back stops the move', () => {
  it('nothing leaves the store that did not reach a record', () => {
    awaiting(X)
    mem.limit = justUnderCopy(SETTINGS, true)
    let first = true
    mem.drop = (k) => {
      if (!k.startsWith('spert_acct:legacy:')) return false
      if (first) {
        first = false
        return false
      }
      return true
    }
    expect(decideLegacyStore({ uid: X }, 1000)).toBe('retry')
    nothingInNeither(mem.m)
  })
})

describe('F3 (M-04): mutants M05, M07 and M20 each go red', () => {
  const rec = (at: number, projects: P[], settingsRaw: string | undefined, live: boolean, origin = 'boot') => JSON.stringify({
    origin, at, raw: JSON.stringify({ state: { ...state(X, projects) }, version: 0 }), ...(settingsRaw === undefined ? {} : { settingsRaw }), live,
  })
  const withPrefs = (prefs: Record<string, unknown>) => JSON.stringify({ state: { projectPrefs: prefs }, version: 0 })

  it('M05: a project already held under older settings is moved again, so its tile colour and archive are the newer ones', () => {
    const p1 = [PROJECTS[0]!]
    mem.load({ [`spert_acct:legacy:${X}:500`]: rec(500, p1, withPrefs({ p1: { color: 'purple' } }), true), 'spert-data': store(X, p1) })
    expect(moveInChunks(X, 'boot', 1000, true, withPrefs({ p1: { color: 'teal', archived: true } }))).toBe(true)
    expect(readLegacyItem(X, 'p1')?.project).toEqual(PROJECTS[0])
    expect(readLegacyItem(X, 'p1')?.pref).toEqual({ color: 'teal', archived: true })
  })

  it('M07: a move at a later reload (live false) never continues the stopped move\'s live record, so Export Attribution still fills', () => {
    awaiting(X)
    mem.limit = justUnderCopy(SETTINGS, true)
    expect(decideLegacyStore({ uid: X }, 1000)).toBe('held')
    // A stop after the first project reached the live record, the store still labelled and holding the rest.
    const stopped = mem.snaps.find((snap) => {
      const keys = [...snap.keys()].filter((k) => k.startsWith(`spert_acct:legacy:${X}:`))
      const left = (JSON.parse(snap.get('spert-data')!) as { state: { projects: P[]; cloudAccountId: string } }).state
      return keys.length === 1 && left.cloudAccountId === X && left.projects.length === PROJECTS.length - 1
    })!
    expect(stopped).toBeDefined()
    mem.load(stopped)
    // Storage is still too full for the copy of what is left, so the reload moves it one project at a time too.
    mem.limit = justUnderCopy(SETTINGS, false)
    resetPersistTargetForTests()
    const writes = mem.writes.length
    expect(decideLegacyStore(null, 2000)).toBe('held') // the reload's first report is null: live false
    expect(mem.writes.slice(writes).filter((k) => k === 'spert-data').length).toBeGreaterThan(1) // the chunked path
    expectRows()
    expect(records().map((r) => r.live).sort()).toEqual([false, true])
    expect(heldAttribution(X)).toEqual({ exportName: 'Ana', exportId: '' })
  })

  it('M20: records of one millisecond are ordered by their key\'s index, whatever order storage lists them in', () => {
    const edited = { ...PROJECTS[0]!, name: 'Edited later', updatedAt: '2026-03-01T00:00:00.000Z' }
    const first: [string, string] = [`spert_acct:legacy:${X}:1000`, rec(1000, [PROJECTS[0]!], undefined, false, 'later')]
    const second: [string, string] = [`spert_acct:legacy:${X}:1000:1`, rec(1000, [edited], undefined, false, 'later')]
    for (const order of [[first, second], [second, first]]) {
      mem.load(new Map(order))
      expect(readLegacyItem(X, 'p1')?.project).toEqual(edited)
    }
  })
})
