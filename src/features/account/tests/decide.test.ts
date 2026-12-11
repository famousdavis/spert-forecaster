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

describe('cloudAccountId empty, no user reported: this browser’s own, in place', () => {
  it("cloudAccountId '' (a mode stuck at cloud, an invitation's switch): everything stays, attribution included", () => {
    localStorage.setItem('spert-data', data(''))
    expect(decideLegacyStore(null)).toBe('browser')
    expect(localStorage.getItem('spert-data')).toBe(data(''))
    expect(localStorage.getItem('spert-settings')).toBe(SETTINGS)
    expect(localStorage.getItem('spert_acct:legacyDecide')).toBeNull()
    expect(localStorage.getItem('spert-storage-mode')).toBe('local')
    expect(legacy()).toEqual([])
  })
})

describe('cloudAccountId names an account: that account\'s cache, held for it whatever auth reports (FX3, §3.3)', () => {
  it('no user reported (a session ended while the page was closed): held for that account, never this browser\'s own', () => {
    localStorage.setItem('spert-data', data('uid-X'))
    expect(decideLegacyStore(null, 1000)).toBe('held')
    const recs = legacy()
    expect(recs.map((r) => r.key)).toEqual(['spert_acct:legacy:uid-X:1000'])
    expect(recs[0]!.rec.origin).toBe('boot')
    expect(recs[0]!.rec.raw).toBe(data('uid-X'))
    expect(recs[0]!.rec.settingsRaw).toBe(SETTINGS)
    expect(JSON.parse(localStorage.getItem('spert-data')!).state).toEqual({ projects: [], sprints: [], _originRef: 'o-1', _changeLog: [], cloudAccountId: '' })
    expect(JSON.parse(localStorage.getItem('spert-settings')!).state).toEqual({ suppressLocalStorageWarning: true })
    expect([localStorage.getItem('spert_acct:legacyDecide'), localStorage.getItem('spert-storage-mode')]).toEqual([null, 'local'])
  })

  it('a refused record changes nothing, with no user reported too: still awaiting, unshown (I1)', () => {
    localStorage.setItem('spert-data', data('uid-X'))
    const orig = Storage.prototype.setItem
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k: string, v: string) {
      if (k.startsWith('spert_acct:legacy:')) throw new Error('QuotaExceededError')
      return orig.call(this, k, v)
    })
    expect(decideLegacyStore(null)).toBe('retry')
    expect([localStorage.getItem('spert-data'), localStorage.getItem('spert-settings'), localStorage.getItem('spert_acct:legacyDecide')])
      .toEqual([data('uid-X'), SETTINGS, '1'])
  })
})

