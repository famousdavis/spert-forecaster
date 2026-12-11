// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// FX18 (Rev-ACCT-FCPR-C-13): W-Q2 fills an empty account Export Attribution only from an `origin: 'boot'` record with
// `live: true` (auth's first report in the deciding page named the store's owner). A record without it fills nothing,
// and its attribution is removed with the rest of its settings at that account's first settle (`consumeLegacySettings`).
// The real decision, records, fill and the provider's decision hook; Firestore is the rules fake. Synthetic data only.
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { renderHook } from '@testing-library/react'
import type { User } from 'firebase/auth'

vi.mock('firebase/firestore', async () => (await import('./acctFake')).firestoreMock())
vi.mock('@/shared/firebase/config', async () => (await import('./acctFake')).configMock())

import { SETTINGS as SETTINGS_COLL, fake, lsEntries } from './acctFake'
import { decideLegacyStore } from '../lib/decide'
import { fillHeldAttribution } from '../lib/settle'
import { heldAttribution } from '../lib/legacy'
import { useLegacyDecision } from '../hooks/useLegacyDecision'

const X = 'uid-alice' // the rules fake's signed-in uid
const data = (label: string, ids = ['p1']) => JSON.stringify({
  state: { projects: ids.map((id) => ({ id, name: `Work ${id}`, updatedAt: '2026-02-01T00:00:00.000Z' })), sprints: [], _originRef: 'o-1', _changeLog: [], cloudAccountId: label },
  version: 0,
})
const SETTINGS = JSON.stringify({ state: { suppressLocalStorageWarning: true, trialCount: 5000, exportName: 'Typed Here', exportId: 'T-1', projectPrefs: { p1: { color: 'blue' } } }, version: 0 })
const records = () => lsEntries(`spert_acct:legacy:${X}:`).map(([, v]) => v as { origin: string; live?: boolean; settingsRaw?: string; prefsOnly?: true })
const account = () => fake.docs.get(`${SETTINGS_COLL}/${X}`) as Record<string, unknown> | undefined
const everywhere = () => Object.keys(localStorage).map((k) => localStorage.getItem(k)).join('\n')
const asUser = (uid: string) => ({ uid }) as unknown as User

function seed(label: string, ids?: string[]): void {
  localStorage.setItem('spert-storage-mode', 'cloud')
  localStorage.setItem('spert_acct:legacyDecide', '1')
  localStorage.setItem('spert-data', data(label, ids))
  localStorage.setItem('spert-settings', SETTINGS)
}

/** The unused value after the first settle: gone from every record and from this browser, the colour kept. */
async function expectNotFilledAndRemoved(): Promise<void> {
  const writes = vi.spyOn(fake, 'setDoc')
  expect(heldAttribution(X)).toEqual({ exportName: '', exportId: '' })
  expect(await fillHeldAttribution(X)).toBe('done')
  expect([account(), writes.mock.calls.length]).toEqual([undefined, 0]) // no account write at all
  expect(records().map((r) => [r.prefsOnly, r.settingsRaw])).toEqual([[true, JSON.stringify({ state: { projectPrefs: { p1: { color: 'blue' } } } })]])
  expect([everywhere().includes('Typed Here'), everywhere().includes('T-1')]).toEqual([false, false])
}

beforeEach(() => {
  localStorage.clear()
  fake.reset()
  vi.restoreAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

describe('FX18: Export Attribution fills only from a record decided with its account\'s session live', () => {
  it('live (the first report named the owner): the empty account attribution is filled, then removed from the record', async () => {
    seed('')
    expect(decideLegacyStore({ uid: X }, 1000)).toBe('held')
    expect(records().map((r) => [r.origin, r.live])).toEqual([['boot', true]])
    expect(await fillHeldAttribution(X)).toBe('done')
    expect(account()).toEqual({ exportName: 'Typed Here', exportId: 'T-1' })
    expect(everywhere().includes('Typed Here')).toBe(false)
  })

  it('not live, labelled for X, first report null (the session had ended): held for X, not filled, the value removed', async () => {
    seed(X)
    expect(decideLegacyStore(null, 1000)).toBe('held')
    expect(records().map((r) => [r.origin, r.live])).toEqual([['boot', false]])
    await expectNotFilledAndRemoved()
  })

  it('not live, labelled for X, first report another uid: the same', async () => {
    seed(X)
    expect(decideLegacyStore({ uid: 'uid-Y' }, 1000)).toBe('held')
    expect(records().map((r) => [r.origin, r.live])).toEqual([['boot', false]])
    await expectNotFilledAndRemoved()
  })

  it('a record without `live` (written before it was recorded): not filled, the value removed', async () => {
    seed(X)
    decideLegacyStore({ uid: X }, 1000)
    const [key, v] = lsEntries(`spert_acct:legacy:${X}:`)[0]!
    const { live: _drop, ...older } = v as Record<string, unknown>
    localStorage.setItem(key, JSON.stringify(older))
    await expectNotFilledAndRemoved()
  })

  it('a record with no row left goes, attribution and all, at the first settle', async () => {
    seed(X, [])
    decideLegacyStore(null, 1000)
    expect(records()).toHaveLength(1)
    expect(await fillHeldAttribution(X)).toBe('done')
    expect([records(), account(), everywhere().includes('Typed Here')]).toEqual([[], undefined, false])
  })

  it('in one page: a decision retried at a later report keeps the FIRST report\'s liveness (null first, X later → not live)', async () => {
    seed(X)
    const orig = Storage.prototype.setItem
    const refuse = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k: string, val: string) {
      if (k.startsWith('spert_acct:legacy:')) throw new DOMException('full', 'QuotaExceededError')
      return orig.call(this, k, val)
    })
    const { result } = renderHook(() => useLegacyDecision({ reasonRef: { current: null }, continuedWithoutRef: { current: false } }))
    result.current.runDecision(null) // auth's first report: no one; storage refuses → the store waits
    expect(localStorage.getItem('spert_acct:legacyDecide')).toBe('1')
    refuse.mockRestore()
    result.current.runDecision(asUser(X)) // X signs in later in this page: decided now, but X was not live at the first
    expect(records().map((r) => [r.origin, r.live])).toEqual([['boot', false]])
    await expectNotFilledAndRemoved()
  })
})
