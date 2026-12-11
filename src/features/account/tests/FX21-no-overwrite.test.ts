// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// FX21 (Orch-ACCT-3): a legacy record is never written over a different one. Two stores moved for one account in the
// same millisecond (by the normal path's copy, by the move made one project at a time, or by another tab) each keep
// their record: before a write, a key holding other content gives way to the next free key (`freshLegacyKey`,
// `{at}:{i}`). Byte-equal content is deduped, as before. Census of the writers of a legacy record key, 3 of 3:
// `persistTarget.ts` `moveAsideForAccount` (a new record, `{at}`), `chunkedMove.ts` `save` (a new or continued record,
// `{at}:{i}`), and `legacy.ts` `saveOrRemove` (rewrites the record it has just read, in the same synchronous step, to
// drop identified rows or consumed settings: never a new record, so not a key choice). Over the quota model of FX14;
// synthetic data only.
import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest'

vi.mock('firebase/firestore', async () => (await import('./acctFake')).firestoreMock())
vi.mock('@/shared/firebase/config', async () => (await import('./acctFake')).configMock())

import { QuotaStorage } from './quotaStorage'
import { decideLegacyStore } from '../lib/decide'
import { readLegacyItem, readLegacyRecords } from '../lib/legacy'
import { moveAsideForAccount, projectStorage, resetPersistTargetForTests, setPersistTarget } from '../lib/persistTarget'

const X = 'uid-X'
const mem = new QuotaStorage()
vi.stubGlobal('localStorage', mem)
afterAll(() => { vi.unstubAllGlobals() })

type P = { id: string; name: string; updatedAt: string; notes: string }
const proj = (id: string, pad: number): P => ({ id, name: `Project ${id}`, updatedAt: '2026-02-01T00:00:00.000Z', notes: 'n'.repeat(pad) })
const store = (label: string, projects: P[], log = 1) => JSON.stringify({
  state: { projects, sprints: [], _originRef: 'o-1', _changeLog: [{ op: 'add', entity: 'project', id: 'x', t: log }], cloudAccountId: label },
  version: 0,
})
const A = [proj('a1', 30), proj('a2', 400)]
const B = [proj('b1', 50), proj('b2', 300)]
const SETTINGS = JSON.stringify({ state: { suppressLocalStorageWarning: true, trialCount: 5000 }, version: 0 })

const recordKeys = () => [...mem.m.keys()].filter((k) => k.startsWith(`spert_acct:legacy:${X}:`)).sort()
/** Every project id held in X's records, by key. */
const held = () => Object.fromEntries(recordKeys().map((k) => [k, (JSON.parse((JSON.parse(mem.getItem(k)!) as { raw: string }).raw) as { state: { projects: P[] } }).state.projects.map((p) => p.id).sort()]))
const allIds = () => [...new Set(Object.values(held()).flat())].sort()

/** The router reads `spert-data` (a labelled store an old tab wrote) at `now`. */
function routerReads(now: number): void {
  resetPersistTargetForTests()
  setPersistTarget('browser')
  vi.spyOn(Date, 'now').mockReturnValue(now)
  projectStorage.getItem('spert-data')
  vi.mocked(Date.now).mockRestore()
}

/** The storage limit at which the copy of `spert-data` is refused by one character (the move goes one project at a time). */
function justUnderCopy(): number {
  const raw = mem.getItem('spert-data')!
  return mem.used() + `spert_acct:legacy:${X}:1000`.length + JSON.stringify({ origin: 'later', at: 1000, raw, live: false }).length - 1
}

beforeEach(() => {
  mem.load({})
  resetPersistTargetForTests()
  vi.restoreAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('FX21, the normal path\'s copy: two stores in one millisecond keep both records', () => {
  it('two different stores moved for X at the same millisecond: two records, the second under {at}:1', () => {
    expect(moveAsideForAccount(X, store(X, A), 'later', 1000)).toBe(true)
    expect(moveAsideForAccount(X, store(X, B), 'later', 1000)).toBe(true)
    expect(held()).toEqual({ [`spert_acct:legacy:${X}:1000`]: ['a1', 'a2'], [`spert_acct:legacy:${X}:1000:1`]: ['b1', 'b2'] })
    // The second is the later of the two (legacy.ts orders by `at`, then the key's index).
    expect(readLegacyRecords(X).records.map((r) => r.key)).toEqual([`spert_acct:legacy:${X}:1000`, `spert_acct:legacy:${X}:1000:1`])
  })

  it('through the decision then the router, both at the same millisecond', () => {
    mem.load({ 'spert-storage-mode': 'cloud', 'spert_acct:legacyDecide': '1', 'spert-settings': SETTINGS, 'spert-data': store(X, A) })
    expect(decideLegacyStore({ uid: X }, 1000)).toBe('held')
    mem.setItem('spert-data', store(X, B)) // an open v0.55.1 tab writes another view of X's
    routerReads(1000)
    expect(allIds()).toEqual(['a1', 'a2', 'b1', 'b2'])
    expect(recordKeys()).toHaveLength(2)
  })

  it('another tab\'s record already at {at}: this page\'s record takes the next key; the other tab\'s bytes are untouched', () => {
    const theirs = JSON.stringify({ origin: 'later', at: 1000, raw: store(X, A), live: false })
    mem.setItem(`spert_acct:legacy:${X}:1000`, theirs)
    mem.setItem('spert-data', store(X, B))
    routerReads(1000)
    expect(mem.getItem(`spert_acct:legacy:${X}:1000`)).toBe(theirs)
    expect(allIds()).toEqual(['a1', 'a2', 'b1', 'b2'])
  })

  it('an unreadable record at {at} is not written over either', () => {
    mem.setItem(`spert_acct:legacy:${X}:1000`, '{not json')
    expect(moveAsideForAccount(X, store(X, B), 'later', 1000)).toBe(true)
    expect([mem.getItem(`spert_acct:legacy:${X}:1000`), recordKeys()]).toEqual(['{not json', [`spert_acct:legacy:${X}:1000`, `spert_acct:legacy:${X}:1000:1`]])
  })

  it('control: byte-equal content stays deduped (same or another millisecond): one record', () => {
    expect(moveAsideForAccount(X, store(X, A), 'later', 1000)).toBe(true)
    expect(moveAsideForAccount(X, store(X, A), 'later', 1000)).toBe(true)
    expect(moveAsideForAccount(X, store(X, A), 'later', 2000)).toBe(true)
    expect(recordKeys()).toEqual([`spert_acct:legacy:${X}:1000`])
  })
})

describe('FX21, the move made one project at a time', () => {
  it('another tab rewrites the record this move is filling: the move continues in a new record; theirs stays as written', () => {
    mem.load({ 'spert-data': store(X, [...A, ...B]) })
    mem.limit = justUnderCopy()
    const theirs = JSON.stringify({ origin: 'later', at: 1000, raw: store(X, [proj('t1', 10)], 7), live: false })
    let first: string | null = null
    let done = false
    mem.onWrite = (k) => {
      if (first === null && k.startsWith(`spert_acct:legacy:${X}:`)) first = k
      // Once this move's first project has left the store, the other tab writes its own record under the move's key.
      if (first !== null && !done && k === 'spert-data') {
        done = true
        mem.m.set(first, theirs)
      }
    }
    routerReads(1000)
    expect(first).toBe(`spert_acct:legacy:${X}:1000:1`)
    expect(mem.getItem(first!)).toBe(theirs)
    // Every project of the store is in a record: the one moved before their write is held again in the new record.
    expect(allIds()).toEqual(['a1', 'a2', 'b1', 'b2', 't1'])
    for (const p of [...A, ...B]) expect(readLegacyItem(X, p.id)?.project).toEqual(p)
  })

  it('control: with no other writer, the move fills one record', () => {
    mem.load({ 'spert-data': store(X, [...A, ...B]) })
    mem.limit = justUnderCopy()
    routerReads(1000)
    expect(held()).toEqual({ [`spert_acct:legacy:${X}:1000:1`]: ['a1', 'a2', 'b1', 'b2'] })
  })
})
