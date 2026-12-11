// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// T15 (I11; ACCOUNT-CONTRACT §9.4, R3; Step 1 §6). A settled signed-in session whose first load fails is
// "unreachable", never an empty list presented as the account's, and the load is retried with no click; a load that
// answers for a session that has ended is never shown as the account's. The body's §9.4 words are in
// `ui.notices.test.tsx`, the backoff in `useCloudSync.firstload.test.ts`. The real sync hook and store; the driver's
// network calls are fakes. Synthetic data only.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import type { User } from 'firebase/auth'
import type { FirestoreProjectDoc } from '@/shared/firebase/types'

const mutableAuth = vi.hoisted(() => ({ currentUser: null as null | { uid: string } }))

vi.mock('@/shared/firebase/firestore-driver', async (orig) => ({
  ...(await orig<object>()),
  loadProjects: vi.fn(),
  subscribeToUserProjects: vi.fn(() => () => {}),
  saveProject: vi.fn(), saveProjectImmediate: vi.fn(), saveProjectUpdateImmediate: vi.fn(), deleteProject: vi.fn(),
  saveSettings: vi.fn(), saveProjectPrefs: vi.fn(), saveProjectOrder: vi.fn(),
}))
vi.mock('@/shared/firebase/config', () => ({ auth: mutableAuth, db: null }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() } }))

import { loadProjects } from '@/shared/firebase/firestore-driver'
import { useProjectStore } from '@/shared/state/project-store'
import { useCloudSync } from '@/shared/hooks/useCloudSync'
import { accountLoadOf, awaitsAccount, resetSessionForTests, useSessionStore } from '../lib/session-store'
import { setPersistTarget } from '../lib/persistTarget'

const A = { uid: 'uid-A' } as User
const B = { uid: 'uid-B' } as User
const doc = (name: string, owner: string): FirestoreProjectDoc => ({
  name, unitOfMeasure: 'pts', createdAt: '2026-02-01T00:00:00.000Z', updatedAt: '2026-02-01T00:00:00.000Z',
  milestones: [], productivityAdjustments: [], sprints: [], owner, members: {}, schemaVersion: 1,
} as unknown as FirestoreProjectDoc)
const docs = (owner: string, ...ids: string[]) => new Map(ids.map((id) => [id, doc(id, owner)] as [string, FirestoreProjectDoc]))
const unavailable = () => Object.assign(new Error('Failed to get documents from server.'), { code: 'unavailable' })
const ids = () => useProjectStore.getState().projects.map((p) => p.id).sort()
const load = () => accountLoadOf(useProjectStore.getState())
const bodyWaits = () => awaitsAccount(useSessionStore.getState().status, load())
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })

/** Each call to loadProjects waits for its own answer. */
const answers: { uid: string; resolve: (m: Map<string, FirestoreProjectDoc>) => void }[] = []

beforeEach(() => {
  vi.useFakeTimers()
  vi.mocked(loadProjects).mockReset().mockImplementation((uid: string) => new Promise((resolve) => { answers.push({ uid, resolve }) }))
  answers.length = 0
  setPersistTarget('account')
  resetSessionForTests('signedIn', 'uid-A')
  mutableAuth.currentUser = A
  useProjectStore.setState({ projects: [], sprints: [], cloudDataLoaded: false, cloudLoadRetrying: false, cloudLoadError: null })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('T15: the first load fails', () => {
  it('unreachable, never an empty list shown as the account\'s; retried with no click; then the account\'s list', async () => {
    vi.mocked(loadProjects).mockRejectedValueOnce(unavailable())
    renderHook(() => useCloudSync(A))
    await advance(0)
    expect([load(), bodyWaits(), ids(), useProjectStore.getState().cloudDataLoaded]).toEqual(['unreachable', true, [], false])
    expect(loadProjects).toHaveBeenCalledTimes(1)
    await advance(2000) // no click, no event: the timer alone
    expect(loadProjects).toHaveBeenCalledTimes(2)
    await act(async () => { answers.at(-1)!.resolve(docs('uid-A', 'a-1', 'a-2')) })
    await advance(0)
    expect([load(), bodyWaits(), ids()]).toEqual(['ready', false, ['a-1', 'a-2']])
  })

  it('a refusal no retry can obviously cure is unreachable too, and also retried on the timer (R3)', async () => {
    vi.mocked(loadProjects).mockRejectedValueOnce(Object.assign(new Error('denied'), { code: 'permission-denied' }))
    renderHook(() => useCloudSync(A))
    await advance(0)
    expect([load(), bodyWaits(), ids()]).toEqual(['unreachable', true, []])
    await advance(2000)
    expect(loadProjects).toHaveBeenCalledTimes(2)
  })
})

describe('T15: a load answered for a session that has ended is never shown as the account\'s', () => {
  it('the same account signs in again: the first session\'s late answer (a stale list) is ignored', async () => {
    const first = renderHook(({ u }) => useCloudSync(u), { initialProps: { u: A as User | null } })
    await advance(0)
    first.rerender({ u: null }) // the session ends
    first.rerender({ u: A }) // and the same person signs in again
    await advance(0)
    expect(answers.map((a) => a.uid)).toEqual(['uid-A', 'uid-A'])
    await act(async () => { answers[1]!.resolve(docs('uid-A', 'now-1', 'now-2')) })
    await advance(0)
    await act(async () => { answers[0]!.resolve(docs('uid-A', 'stale-1')) })
    await advance(0)
    expect(ids()).toEqual(['now-1', 'now-2'])
  })

  it('another person is signed in before the effect is torn down: the first person\'s answer is ignored', async () => {
    renderHook(() => useCloudSync(A))
    await advance(0)
    mutableAuth.currentUser = B
    await act(async () => { answers[0]!.resolve(docs('uid-A', 'a-1')) })
    await advance(0)
    expect([ids(), useProjectStore.getState().cloudDataLoaded]).toEqual([[], false])
  })
})
