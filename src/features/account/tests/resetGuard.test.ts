// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// FX1, the reset guard on its own (ACCOUNT-CONTRACT §8 step 5, I4): an in-memory reset of the persisted stores never
// reaches this browser's records, WHATEVER the persist target. Here the target is 'browser' throughout, the case the
// router alone does not cover (Firebase's null can switch it before a reset; a Terms sign-out at a settle with no hint
// resets while the page shows the browser's store). The real stores and router; synthetic data only.
import { describe, it, expect, beforeEach, vi } from 'vitest'

vi.mock('firebase/auth', async () => ({ signOut: (await import('./acctFake')).fakeSignOut(() => null) }))

import { useProjectStore } from '@/shared/state/project-store'
import { useSettingsStore } from '@/shared/state/settings-store'
import { browserViewUnread, getPersistTarget, resetPersistTargetForTests, setPersistTarget } from '../lib/persistTarget'
import { resetInMemory, showBrowserStore } from '../lib/sessionSteps'

const DATA = JSON.stringify({
  state: {
    projects: [{ id: 'own-1', name: 'My own project', unitOfMeasure: 'pts', createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-01T00:00:00.000Z' }],
    sprints: [], _originRef: 'origin-browser', _changeLog: [{ t: 1, op: 'add', entity: 'project', id: 'own-1' }], cloudAccountId: '',
  },
  version: 0,
})
// Without the per-device field, so even a merge of it would change the bytes.
const SETTINGS = JSON.stringify({ state: { exportName: 'Browser Person', exportId: 'B-1', trialCount: 5000, projectPrefs: {} }, version: 0 })
const records = () => [localStorage.getItem('spert-data'), localStorage.getItem('spert-settings')]

/** The page shows this browser's own store, with an account's in-memory state on top (what a reset would clear). */
async function browserShownWithMemory() {
  localStorage.setItem('spert-data', DATA)
  localStorage.setItem('spert-settings', SETTINGS)
  setPersistTarget('browser')
  await useProjectStore.persist.rehydrate()
  await useSettingsStore.persist.rehydrate()
  expect([useProjectStore.getState().projects.map((p) => p.id), useSettingsStore.getState().exportName]).toEqual([['own-1'], 'Browser Person'])
}

beforeEach(() => {
  localStorage.clear()
  resetPersistTargetForTests()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('the reset guard: target \'browser\', and the browser\'s records stay byte-for-byte', () => {
  it('resetInMemory empties memory and writes nothing to spert-data or spert-settings', async () => {
    await browserShownWithMemory()
    const before = records()
    resetInMemory()
    expect(getPersistTarget()).toBe('browser')
    expect([useProjectStore.getState().projects, useSettingsStore.getState().exportName, useSettingsStore.getState().trialCount])
      .toEqual([[], '', 10000])
    expect(records()).toEqual(before)
  })

  it('clearProjectsOnSignOut alone writes nothing to spert-data', async () => {
    await browserShownWithMemory()
    const before = records()
    useProjectStore.getState().clearProjectsOnSignOut()
    expect([useProjectStore.getState().projects, records()]).toEqual([[], before])
  })

  it('after the reset and before a re-read, a write carries nothing of the reset over the records; only the per-device field reaches spert-settings', async () => {
    await browserShownWithMemory()
    const before = records()
    resetInMemory()
    expect(browserViewUnread()).toBe(true)
    useProjectStore.getState().addProject({ name: 'Written too early', unitOfMeasure: 'pts' } as never)
    useSettingsStore.getState().setTrialCount(50000)
    useSettingsStore.getState().setSuppressLocalStorageWarning(true)
    const settings = JSON.parse(localStorage.getItem('spert-settings')!) as { state: Record<string, unknown> }
    // As while signed in: the per-device field is this device's whatever the session (§3.1); nothing else moves.
    expect([localStorage.getItem('spert-data'), settings.state]).toEqual([before[0], {
      exportName: 'Browser Person', exportId: 'B-1', trialCount: 5000, projectPrefs: {}, suppressLocalStorageWarning: true,
    }])
  })

  it('the re-read ends it: memory is the browser\'s records again, and writes reach them', async () => {
    await browserShownWithMemory()
    resetInMemory()
    await showBrowserStore()
    expect([browserViewUnread(), useProjectStore.getState().projects.map((p) => p.id), useSettingsStore.getState().exportName])
      .toEqual([false, ['own-1'], 'Browser Person'])
    useSettingsStore.getState().setTrialCount(50000)
    useProjectStore.getState().addProject({ name: 'Written after the re-read', unitOfMeasure: 'pts' } as never)
    expect((JSON.parse(localStorage.getItem('spert-settings')!) as { state: { trialCount: number } }).state.trialCount).toBe(50000)
    expect((JSON.parse(localStorage.getItem('spert-data')!) as { state: { projects: { name: string }[] } }).state.projects.map((p) => p.name))
      .toEqual(['My own project', 'Written after the re-read'])
  })
})
