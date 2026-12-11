// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// ACCT26 (BUILD-SPEC §7; D24 F6): the sync's part in the account-held settings. Export Attribution is saved to the
// account with the seven (never to the browser record); the person's reorder writes the shown list as the account's
// `projectOrder` (pruning ids that are no longer rows); the stored order is applied to every view once the account's
// settings have been read, the rows it does not name after it; and the sync never reads or writes the settings at a
// settle (they are read in their own effect).

import { describe, it, expect, beforeEach, vi } from 'vitest'
import { renderHook, act, waitFor } from '@testing-library/react'
import { useProjectStore } from '@/shared/state/project-store'
import { useSettingsStore } from '@/shared/state/settings-store'
import type { FirestoreProjectDoc, SyncEvent } from '@/shared/firebase/types'

const mutableAuth = vi.hoisted(() => ({ currentUser: { uid: 'user-1' } as import('firebase/auth').User | null }))

vi.mock('@/shared/firebase/firestore-driver', () => ({
  loadProjects: vi.fn(),
  saveProject: vi.fn(),
  saveProjectImmediate: vi.fn(),
  saveProjectUpdateImmediate: vi.fn(),
  deleteProject: vi.fn(),
  cancelPendingSaves: vi.fn(),
  cancelPendingProjectSaves: vi.fn(),
  subscribeToUserProjects: vi.fn(),
  saveSettings: vi.fn(),
  saveProjectPrefs: vi.fn(),
  saveProjectOrder: vi.fn(),
  flushPendingSaves: vi.fn(),
  isProjectSaveOutstanding: vi.fn(),
  debouncedWrites: vi.fn(() => ({ projectIds: [], other: false })),
  SAVE_DEBOUNCE_MS: 200,
}))
vi.mock('@/shared/firebase/sync-bus', () => ({ syncBus: { subscribe: vi.fn(), emit: vi.fn() } }))
vi.mock('@/shared/firebase/config', () => ({ auth: mutableAuth }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() } }))

import { loadProjects, saveProjectOrder, saveSettings, subscribeToUserProjects } from '@/shared/firebase/firestore-driver'
import { syncBus } from '@/shared/firebase/sync-bus'
import { useCloudSync } from './useCloudSync'
import { useAccountHeld } from '@/features/account/lib/accountHeld'
import { resetSessionForTests } from '@/features/account/lib/session-store'
import { setPersistTarget } from '@/features/account/lib/persistTarget'
import { orderedBy } from '@/features/account/lib/accountOrder'
import { forgetAccountRows, latestAccountRows } from '@/features/account/lib/accountRows'

const TS = '2026-01-01T00:00:00.000Z'
const user = { uid: 'user-1' } as import('firebase/auth').User
const cloudDoc = (name: string): FirestoreProjectDoc => ({
  name, unitOfMeasure: 'pts', createdAt: TS, updatedAt: TS, milestones: [], productivityAdjustments: [], sprints: [],
  owner: 'user-1', members: {}, schemaVersion: 1,
})
const docs = (...ids: string[]) => new Map(ids.map((id) => [id, cloudDoc(id)] as [string, FirestoreProjectDoc]))
const order = () => useProjectStore.getState().projects.map((p) => p.id)

let bus: ((event: SyncEvent) => void) | undefined
let snapshot: ((d: Map<string, FirestoreProjectDoc>, confirmed?: ReadonlySet<string>) => void) | undefined

beforeEach(() => {
  bus = undefined
  snapshot = undefined
  vi.resetAllMocks()
  localStorage.clear()
  setPersistTarget('account')
  mutableAuth.currentUser = user
  resetSessionForTests('signedIn', 'user-1')
  useAccountHeld.setState({ readFor: null, projectOrder: null })
  useProjectStore.setState({ projects: [], sprints: [], cloudDataLoaded: false, viewingProjectId: null })
  vi.mocked(loadProjects).mockResolvedValue(docs('a', 'b', 'c'))
  vi.mocked(subscribeToUserProjects).mockImplementation((_uid, cb) => { snapshot = cb; return () => {} })
  vi.mocked(syncBus.subscribe).mockImplementation((handler) => {
    bus = handler as (e: SyncEvent) => void
    return () => {}
  })
})

async function loaded() {
  const r = renderHook(() => useCloudSync(user))
  await waitFor(() => expect(useProjectStore.getState().cloudDataLoaded).toBe(true))
  return r
}

describe('Export Attribution, signed in', () => {
  it('settings:save hands the driver a reader of the CURRENT values, attribution included; the browser record is not written', async () => {
    localStorage.setItem('spert-settings', JSON.stringify({ state: { exportName: 'Browser', suppressLocalStorageWarning: false }, version: 0 }))
    const before = localStorage.getItem('spert-settings')
    await loaded()
    useAccountHeld.setState({ readFor: 'user-1' })
    act(() => { useSettingsStore.getState().setExportName('Account Name') })
    act(() => bus!({ type: 'settings:save' }))
    const [uid, read] = vi.mocked(saveSettings).mock.calls[0]
    act(() => { useSettingsStore.getState().setExportId('ACC-1') })
    expect([uid, (read as () => unknown)()]).toEqual(['user-1', expect.objectContaining({ exportName: 'Account Name', exportId: 'ACC-1' })])
    expect(localStorage.getItem('spert-settings')).toBe(before)
  })
})

describe('F6: the order', () => {
  it('order:save: the shown list becomes the account\'s order, written by saveProjectOrder (ids no longer rows pruned)', async () => {
    useAccountHeld.setState({ readFor: 'user-1', projectOrder: ['gone', 'c', 'a'] })
    await loaded()
    expect(order()).toEqual(['c', 'a', 'b'])
    act(() => { useProjectStore.getState().reorderProjects(['b', 'c', 'a']) })
    act(() => bus!({ type: 'order:save' }))
    const [uid, read] = vi.mocked(saveProjectOrder).mock.calls[0]
    expect([uid, read(), useAccountHeld.getState().projectOrder]).toEqual(['user-1', ['b', 'c', 'a'], ['b', 'c', 'a']])
  })

  it('the stored order is applied to every view: named rows first, the others after in their order, unknown ids ignored', async () => {
    useAccountHeld.setState({ readFor: 'user-1', projectOrder: ['c', 'zz', 'a'] })
    await loaded()
    expect(order()).toEqual(['c', 'a', 'b'])
    act(() => snapshot!(docs('a', 'b', 'c', 'd')))
    expect(order()).toEqual(['c', 'a', 'b', 'd'])
  })

  it('before the account\'s settings are read, or with no stored order: the server\'s order', async () => {
    useAccountHeld.setState({ readFor: null, projectOrder: ['c', 'b', 'a'] })
    await loaded()
    expect(order()).toEqual(['a', 'b', 'c'])
    useAccountHeld.setState({ readFor: 'user-1', projectOrder: null })
    act(() => snapshot!(docs('a', 'b', 'c')))
    expect(order()).toEqual(['a', 'b', 'c'])
  })

  it('nothing writes the order or the settings at a settle: the first load and its snapshots send neither', async () => {
    useAccountHeld.setState({ readFor: 'user-1', projectOrder: ['c', 'a'] })
    await loaded()
    act(() => snapshot!(docs('a', 'b', 'c')))
    expect([vi.mocked(saveProjectOrder).mock.calls.length, vi.mocked(saveSettings).mock.calls.length]).toEqual([0, 0])
  })
})

describe('orderedBy (pure)', () => {
  const rows = ['a', 'b', 'c', 'd'].map((id) => ({ id }))
  it('a stored id named twice keeps its first place', () => {
    expect(orderedBy(rows, ['c', 'a', 'c']).map((r) => r.id)).toEqual(['c', 'a', 'b', 'd'])
  })
  it('unknown ids ignored; unnamed rows after, in their order', () => {
    expect(orderedBy(rows, ['zz', 'd', 'yy', 'b']).map((r) => r.id)).toEqual(['d', 'b', 'a', 'c'])
  })
})

describe('ACCT26 FX13: the account rows carry each row\'s server confirmation; the project store does not change', () => {
  const confirmedNow = () => [...(latestAccountRows('user-1')?.confirmed ?? ['(no rows)'])].sort()

  it('the settle\'s read: the ids loadProjects reports confirmed, and only those', async () => {
    forgetAccountRows()
    vi.mocked(loadProjects).mockImplementation(async (_uid, confirmed) => { confirmed?.add('a'); return docs('a', 'b') })
    await loaded()
    expect([confirmedNow(), order()]).toEqual([['a'], ['a', 'b']])
  })

  it('each snapshot: the ids its documents vouch for; a snapshot that names none vouches for none', async () => {
    forgetAccountRows()
    await loaded()
    act(() => snapshot!(docs('a', 'b', 'c'), new Set(['c', 'a'])))
    expect([confirmedNow(), order()]).toEqual([['a', 'c'], ['a', 'b', 'c']])
    act(() => snapshot!(docs('a', 'b', 'c')))
    expect([confirmedNow(), order()]).toEqual([[], ['a', 'b', 'c']])
  })
})
