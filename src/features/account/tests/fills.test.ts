// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// D24 W-Q4 (C2-10) and F6 at a ticked move: W-Q4 fills only what the account lacks, field by field, never replacing,
// also after an earlier write; the order is seeded from the order shown only by a ticked move. D24 W-Q2 as amended
// (2026-12-11, FX9): a move never fills Export Attribution from this browser's settings; only the first settle fills
// an empty one, from the person's own old cloud-mode store.
import { describe, it, expect, beforeEach, vi } from 'vitest'

vi.mock('firebase/firestore', async () => (await import('./acctFake')).firestoreMock())
vi.mock('@/shared/firebase/config', async () => (await import('./acctFake')).configMock())

import { SETTINGS, fake, project, seedBrowser, seedBrowserSettings } from './acctFake'
import { moveItems } from '../lib/upload'
import { moveSettingsWrite } from '../lib/accountSettings'
import { fillHeldAttribution } from '../lib/settle'
import { heldAttribution } from '../lib/legacy'
import { endSession } from '../lib/sessionEnd'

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
    seedBrowserSettings({ ...BROWSER, trialCount: 50000 })
    await move('p2')
    expect(account().trialCount).toBe(5000)
  })

  it('a browser value of the wrong shape fills nothing', () => {
    const w = moveSettingsWrite({}, { newId: 'n', shownOrder: [], browser: { trialCount: 'lots' } })
    expect(w.payload).not.toHaveProperty('trialCount')
  })
})

describe('W-Q2 as amended (FX9): a move never fills Export Attribution from this browser\'s settings', () => {
  it('an empty account attribution stays empty after a move, whatever this browser holds', async () => {
    fake.docs.set(`${SETTINGS}/${UID}`, { exportName: '', exportId: '' })
    await move('p1')
    expect([account().exportName, account().exportId]).toEqual(['', ''])
    expect(account().trialCount).toBe(5000) // W-Q4's fills still happen
  })

  it('an account with no settings document: the move writes no attribution field', async () => {
    await move('p1')
    expect(Object.keys(account()).filter((k) => k.startsWith('export'))).toEqual([])
  })

  it('the write itself carries no attribution field', () => {
    const w = moveSettingsWrite({}, { newId: 'n', shownOrder: [], browser: BROWSER })
    expect(Object.keys(w.payload).filter((k) => k.startsWith('export'))).toEqual([])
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

const holdAttribution = () => localStorage.setItem(`spert_acct:legacy:${UID}:1`, JSON.stringify({
  origin: 'boot', at: 1, raw: JSON.stringify({ state: { projects: [], sprints: [], _originRef: 'o', _changeLog: [], cloudAccountId: '' }, version: 0 }),
  settingsRaw: JSON.stringify({ state: { exportName: 'Held Name', exportId: '', trialCount: 50000 }, version: 0 }),
  live: true, // decided with this account's session live (FX18)
}))

describe('F6: nothing writes the order at a settle', () => {
  it('W-Q2\'s fill at the first settle writes the empty attribution only, never an order', async () => {
    holdAttribution()
    expect(await fillHeldAttribution(UID)).toBe('done')
    expect(account()).toEqual({ exportName: 'Held Name' })
  })
})

describe('W-Q2 at the first settle (FX11 M15): the held attribution is consumed only after its write succeeds', () => {
  const settingsWrites = () => vi.spyOn(fake, 'setDoc')

  it('a failing WRITE leaves the held attribution for the next settle, which fills it', async () => {
    holdAttribution()
    const spy = settingsWrites().mockRejectedValueOnce(Object.assign(new Error('unavailable'), { code: 'unavailable' }))
    expect(await fillHeldAttribution(UID)).toBe('retry')
    expect(spy).toHaveBeenCalledTimes(1)
    expect(heldAttribution(UID)).toEqual({ exportName: 'Held Name', exportId: '' })
    expect(fake.docs.get(`${SETTINGS}/${UID}`)).toBeUndefined()
    spy.mockRestore()
    expect(await fillHeldAttribution(UID)).toBe('done')
    expect([account(), heldAttribution(UID)]).toEqual([{ exportName: 'Held Name' }, { exportName: '', exportId: '' }])
  })

  it('a write still in flight when the session ends consumes nothing', async () => {
    holdAttribution()
    fake.state.hangWrites = true
    const spy = settingsWrites()
    const pending = fillHeldAttribution(UID)
    await vi.waitFor(() => expect(spy).toHaveBeenCalledTimes(1))
    endSession()
    expect(await pending).toBe('retry')
    expect(heldAttribution(UID)).toEqual({ exportName: 'Held Name', exportId: '' })
    spy.mockRestore()
  })
})
