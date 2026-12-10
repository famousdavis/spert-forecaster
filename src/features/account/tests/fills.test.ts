// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// D24 W-Q4 (C2-10), W-Q2 and F6 at a ticked move: each fills only what the account lacks, field by field, never
// replacing, also after an earlier write; the order is seeded from the order shown only by a ticked move.
import { describe, it, expect, beforeEach, vi } from 'vitest'

vi.mock('firebase/firestore', async () => (await import('./acctFake')).firestoreMock())
vi.mock('@/shared/firebase/config', async () => (await import('./acctFake')).configMock())

import { SETTINGS, fake, project, seedBrowser, seedBrowserSettings } from './acctFake'
import { moveItems } from '../lib/upload'
import { moveSettingsWrite } from '../lib/accountSettings'
import { fillHeldAttribution } from '../lib/settle'

const UID = 'uid-alice'
const BROWSER = {
  autoRecalculate: true, trialCount: 5000, defaultChartFontSize: 'large', defaultCustomPercentile: 70,
  defaultCustomPercentile2: 40, defaultResultsPercentiles: [20, 50], distributionsEnabled: ['gamma'],
  exportName: 'Browser Name', exportId: 'B-1', suppressLocalStorageWarning: true,
}
const account = () => fake.docs.get(`${SETTINGS}/${UID}`) as Record<string, unknown>
const move = (id: string, shown = ['a-1', 'a-2']) => moveItems(UID, [{ src: 'local', id }], { shownOrder: () => shown })

beforeEach(() => {
  localStorage.clear()
  fake.reset()
  seedBrowser([project('p1', 'One'), project('p2', 'Two')])
  seedBrowserSettings(BROWSER)
})

describe('W-Q4: each ABSENT account setting is filled from the browser\'s, never replaced', () => {
  it('per field: present fields stay, absent ones are filled, per-device ones never travel', async () => {
    fake.docs.set(`${SETTINGS}/${UID}`, { autoRecalculate: false, trialCount: 20000 })
    await move('p1')
    const a = account()
    expect([a.autoRecalculate, a.trialCount]).toEqual([false, 20000])
    expect([a.defaultChartFontSize, a.defaultCustomPercentile, a.defaultResultsPercentiles, a.distributionsEnabled]).toEqual(['large', 70, [20, 50], ['gamma']])
    expect(a).not.toHaveProperty('suppressLocalStorageWarning')
  })

  it('after an earlier write: a later move never replaces what the first one filled', async () => {
    await move('p1')
    seedBrowserSettings({ ...BROWSER, trialCount: 50000, exportName: 'Someone Else' })
    await move('p2')
    expect([account().trialCount, account().exportName]).toEqual([5000, 'Browser Name'])
  })

  it('a browser value of the wrong shape fills nothing', () => {
    const w = moveSettingsWrite({}, { newId: 'n', shownOrder: [], browser: { trialCount: 'lots' } })
    expect(w.payload).not.toHaveProperty('trialCount')
  })
})

describe('W-Q2 at a move: an EMPTY account attribution is filled, each field alone', () => {
  it('fills an empty name, keeps a set identifier', async () => {
    fake.docs.set(`${SETTINGS}/${UID}`, { exportName: '', exportId: 'ACCOUNT-ID' })
    await move('p1')
    expect([account().exportName, account().exportId]).toEqual(['Browser Name', 'ACCOUNT-ID'])
  })
})

describe('nothing to fill with, nothing written', () => {
  it('an empty browser attribution writes no attribution field', async () => {
    seedBrowserSettings({ ...BROWSER, exportName: '', exportId: '' })
    await move('p1')
    expect(Object.keys(account()).filter((k) => k.startsWith('export'))).toEqual([])
  })
})

describe('F6: the order is written only by a ticked move', () => {
  it('absent: seeded with the order shown, then the moved id appended; a second move appends again', async () => {
    const [r1] = await move('p1')
    const id1 = (r1 as { accountId: string }).accountId
    expect(account().projectOrder).toEqual(['a-1', 'a-2', id1])
    const [r2] = await move('p2', ['ignored, the account has an order now'])
    expect(account().projectOrder).toEqual(['a-1', 'a-2', id1, (r2 as { accountId: string }).accountId])
  })

  it('present: appended, never re-seeded', async () => {
    fake.docs.set(`${SETTINGS}/${UID}`, { projectOrder: ['z-9'] })
    const [r] = await move('p1')
    expect(account().projectOrder).toEqual(['z-9', (r as { accountId: string }).accountId])
  })
})

describe('F6: nothing writes the order at a settle', () => {
  it('W-Q2\'s fill at the first settle writes the empty attribution only, never an order', async () => {
    localStorage.setItem(`spert_acct:legacy:${UID}:1`, JSON.stringify({
      origin: 'boot', at: 1, raw: JSON.stringify({ state: { projects: [], sprints: [], _originRef: 'o', _changeLog: [], cloudAccountId: '' }, version: 0 }),
      settingsRaw: JSON.stringify({ state: { exportName: 'Held Name', exportId: '', trialCount: 50000 }, version: 0 }),
    }))
    expect(await fillHeldAttribution(UID)).toBe('done')
    expect(account()).toEqual({ exportName: 'Held Name' })
  })
})
