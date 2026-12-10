// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// D24 W-Q0: auth's first report decides a cloud-mode store left from before the release (F1, F2, C2-09).
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { decideLegacyStore } from '../lib/decide'

const data = (cid: string) =>
  JSON.stringify({ state: { projects: [{ id: 'p1', name: 'Work' }], sprints: [{ id: 's1', projectId: 'p1' }], _originRef: 'o-1', _changeLog: [{ t: 1 }], cloudAccountId: cid }, version: 0 })
const SETTINGS = JSON.stringify({ state: { suppressLocalStorageWarning: true, trialCount: 5000, exportName: 'Ana', exportId: '123', projectPrefs: { p1: { color: 'blue' } } }, version: 0 })

function legacy(): { key: string; rec: { origin: string; raw: string; settingsRaw?: string } }[] {
  const out = []
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i)!
    if (key.startsWith('spert_acct:legacy:')) out.push({ key, rec: JSON.parse(localStorage.getItem(key)!) })
  }
  return out
}

beforeEach(() => {
  localStorage.clear()
  vi.restoreAllMocks()
  localStorage.setItem('spert-storage-mode', 'cloud')
  localStorage.setItem('spert_acct:legacyDecide', '1')
  localStorage.setItem('spert-settings', SETTINGS)
})

describe('no user reported: this browser’s own, in place', () => {
  it("cloudAccountId '' (a mode stuck at cloud, an invitation's switch): everything stays, attribution included", () => {
    localStorage.setItem('spert-data', data(''))
    expect(decideLegacyStore(null)).toBe('browser')
    expect(localStorage.getItem('spert-data')).toBe(data(''))
    expect(localStorage.getItem('spert-settings')).toBe(SETTINGS)
    expect(localStorage.getItem('spert_acct:legacyDecide')).toBeNull()
    expect(localStorage.getItem('spert-storage-mode')).toBe('local')
    expect(legacy()).toEqual([])
  })

  it('cloudAccountId set (a session ended while the page was closed): projects stay, the label goes, attribution is held for that account (C2-09)', () => {
    localStorage.setItem('spert-data', data('uid-X'))
    expect(decideLegacyStore(null, 1000)).toBe('browser')
    const state = JSON.parse(localStorage.getItem('spert-data')!).state
    expect(state.projects).toEqual([{ id: 'p1', name: 'Work' }])
    expect(state.sprints).toHaveLength(1)
    expect(state.cloudAccountId).toBe('')
    const s = JSON.parse(localStorage.getItem('spert-settings')!).state
    expect([s.exportName, s.exportId, s.trialCount, s.projectPrefs]).toEqual(['', '', 5000, { p1: { color: 'blue' } }])
    const recs = legacy()
    expect(recs).toHaveLength(1)
    expect(recs[0]!.key).toBe('spert_acct:legacy:uid-X:1000')
    expect(JSON.parse(recs[0]!.rec.settingsRaw!).state).toEqual({ exportName: 'Ana', exportId: '123' })
    expect(JSON.parse(recs[0]!.rec.raw).state.projects).toEqual([])
  })
})

describe('user X reported: it waits for its account, unshown (F1)', () => {
  it("cloudAccountId '' and X: held for X, browser store emptied keeping _originRef, settings keep the per-device switch only", () => {
    localStorage.setItem('spert-data', data(''))
    expect(decideLegacyStore({ uid: 'uid-X' }, 2000)).toBe('held')
    const recs = legacy()
    expect(recs.map((r) => r.key)).toEqual(['spert_acct:legacy:uid-X:2000'])
    expect(recs[0]!.rec.origin).toBe('boot')
    expect(recs[0]!.rec.raw).toBe(data(''))
    expect(recs[0]!.rec.settingsRaw).toBe(SETTINGS)
    expect(JSON.parse(localStorage.getItem('spert-data')!).state).toEqual({ projects: [], sprints: [], _originRef: 'o-1', _changeLog: [], cloudAccountId: '' })
    expect(JSON.parse(localStorage.getItem('spert-settings')!).state).toEqual({ suppressLocalStorageWarning: true })
    expect(localStorage.getItem('spert_acct:legacyDecide')).toBeNull()
    expect(localStorage.getItem('spert-storage-mode')).toBe('local')
  })

  it('cloudAccountId names W, X reported: held for W, its own account (I3)', () => {
    localStorage.setItem('spert-data', data('uid-W'))
    decideLegacyStore({ uid: 'uid-X' }, 3000)
    expect(legacy().map((r) => r.key)).toEqual(['spert_acct:legacy:uid-W:3000'])
  })

  it('a refused record changes nothing: still awaiting, unshown, the store byte for byte (I1)', () => {
    localStorage.setItem('spert-data', data(''))
    const orig = Storage.prototype.setItem
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k: string, v: string) {
      if (k.startsWith('spert_acct:legacy:')) throw new Error('QuotaExceededError')
      return orig.call(this, k, v)
    })
    expect(decideLegacyStore({ uid: 'uid-X' })).toBe('retry')
    expect(localStorage.getItem('spert-data')).toBe(data(''))
    expect(localStorage.getItem('spert-settings')).toBe(SETTINGS)
    expect(localStorage.getItem('spert_acct:legacyDecide')).toBe('1')
    expect(localStorage.getItem('spert-storage-mode')).toBe('cloud')
  })
})

it('does nothing when no decision is awaited', () => {
  localStorage.removeItem('spert_acct:legacyDecide')
  localStorage.setItem('spert-data', data('uid-X'))
  expect(decideLegacyStore(null)).toBe('none')
  expect(localStorage.getItem('spert-data')).toBe(data('uid-X'))
})
