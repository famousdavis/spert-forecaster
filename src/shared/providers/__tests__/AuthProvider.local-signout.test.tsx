// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { useEffect } from 'react'
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { act, render, waitFor } from '@testing-library/react'
import type { User } from 'firebase/auth'
import type { Project, Sprint } from '@/shared/types'

// Sign-out clears the account's projects from this browser (cloud mode) and
// never the browser's own projects (local mode). Unlike
// AuthProvider.signout.test.tsx, the project store and the storage-mode store
// here are the REAL stores, persisting to (jsdom) localStorage, so the
// assertions read what a reload would read. Firebase is mocked throughout:
// nobody signs in to anything.

const hoisted = vi.hoisted(() => ({
  capturedCallback: null as ((user: User | null) => void) | null,
  mutableAuth: { currentUser: null as User | null },
}))

vi.mock('firebase/auth', () => ({
  onAuthStateChanged: (_auth: unknown, cb: (user: User | null) => void) => {
    hoisted.capturedCallback = cb
    return () => {}
  },
}))

vi.mock('@/shared/firebase/config', () => ({
  auth: hoisted.mutableAuth,
  db: null,
  isFirebaseAvailable: true,
  functionsInstance: null,
}))

vi.mock('@/shared/firebase/auth', () => ({
  signOut: vi.fn().mockResolvedValue(undefined),
  signInWithGoogle: vi.fn(),
  signInWithMicrosoft: vi.fn(),
}))

vi.mock('@/shared/firebase/firestore-driver', () => ({
  cancelPendingSaves: vi.fn(),
}))

vi.mock('@/shared/firebase/callables', () => ({
  callClaimPendingInvitations: vi.fn().mockResolvedValue({ claimed: [] }),
}))

vi.mock('@/shared/firebase/profileWrites', () => ({
  writeUserProfile: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('@/features/auth/lib/tos', () => ({
  isTosCached: vi.fn(() => true),
  cacheTos: vi.fn(),
  clearTosCache: vi.fn(),
  hasPendingWrite: vi.fn(() => false),
  clearPendingWrite: vi.fn(),
  checkFirestoreTos: vi.fn().mockResolvedValue('current'),
  writeToSAcceptance: vi.fn().mockResolvedValue(undefined),
}))

import * as tosModule from '@/features/auth/lib/tos'
import * as firebaseAuthModule from '@/shared/firebase/auth'
import { useProjectStore } from '@/shared/state/project-store'
import { useStorageModeStore } from '@/shared/state/storage-mode-store'
import { AuthProvider, useAuth } from '../AuthProvider'

const SPERT_DATA = 'spert-data'
const fakeUser = { uid: 'u1', providerData: [{ providerId: 'google.com' }] } as unknown as User

const PROJECTS = [
  { id: 'p1', name: 'Alpha', unitOfMeasure: 'Story Points', createdAt: '2026-11-01T00:00:00.000Z' },
  { id: 'p2', name: 'Beta', unitOfMeasure: 'Story Points', createdAt: '2026-11-02T00:00:00.000Z' },
  { id: 'p3', name: 'Gamma', unitOfMeasure: 'Story Points', createdAt: '2026-11-03T00:00:00.000Z' },
] as Project[]
const SPRINTS = [
  {
    id: 's1', projectId: 'p1', sprintNumber: 1, sprintStartDate: '2026-11-02', sprintFinishDate: '2026-11-13',
    doneValue: 21, includedInForecast: true, createdAt: '2026-11-13T00:00:00.000Z', updatedAt: '2026-11-13T00:00:00.000Z',
  },
] as Sprint[]
const CHANGE_LOG = [{ t: 1764547200, op: 'add-project', entity: 'p1' }]

function fire(user: User | null) {
  if (!hoisted.capturedCallback) throw new Error('onAuthStateChanged callback was not captured')
  hoisted.capturedCallback(user)
}

function persisted(): { projects: Project[]; sprints: Sprint[]; _changeLog: unknown[]; cloudAccountId: string } {
  const raw = localStorage.getItem(SPERT_DATA)
  if (!raw) throw new Error('spert-data is absent')
  return JSON.parse(raw).state
}

/** N projects in the store and in spert-data, in the given mode, labelled with the given account. */
function seed(mode: 'local' | 'cloud', cloudAccountId: string) {
  useStorageModeStore.getState().setMode(mode)
  useProjectStore.setState({
    projects: PROJECTS,
    sprints: SPRINTS,
    _changeLog: CHANGE_LOG as never,
    cloudAccountId,
  })
  // Control: the seed reached memory and localStorage, so a later "survives"
  // assertion cannot pass on a store that was never filled.
  expect(useProjectStore.getState().projects).toHaveLength(3)
  expect(persisted().projects.map((p) => p.id)).toEqual(['p1', 'p2', 'p3'])
  expect(persisted().sprints).toHaveLength(1)
}

function expectKept() {
  const state = useProjectStore.getState()
  expect(state.projects.map((p) => p.id)).toEqual(['p1', 'p2', 'p3'])
  expect(state.sprints.map((s) => s.id)).toEqual(['s1'])
  expect(state._changeLog).toEqual(CHANGE_LOG)
  const disk = persisted()
  expect(disk.projects.map((p) => p.id)).toEqual(['p1', 'p2', 'p3'])
  expect(disk.sprints.map((s) => s.id)).toEqual(['s1'])
  expect(disk._changeLog).toEqual(CHANGE_LOG)
}

function expectCleared() {
  const state = useProjectStore.getState()
  expect(state.projects).toEqual([])
  expect(state.sprints).toEqual([])
  expect(state.cloudAccountId).toBe('')
  const disk = persisted()
  expect(disk.projects).toEqual([])
  expect(disk.sprints).toEqual([])
  expect(disk.cloudAccountId).toBe('')
}

/** Mounts the provider, signs fakeUser in, and returns the context's signOut. */
async function mountSignedIn(): Promise<() => Promise<void>> {
  const ref: { current: (() => Promise<void>) | null } = { current: null }
  function Consumer() {
    const { signOut } = useAuth()
    useEffect(() => { ref.current = signOut }, [signOut])
    return null
  }
  render(<AuthProvider><Consumer /></AuthProvider>)
  await act(async () => { fire(fakeUser) })
  return () => ref.current!()
}

describe('sign-out keeps the browser\'s own projects in local mode', () => {
  beforeEach(() => {
    hoisted.capturedCallback = null
    hoisted.mutableAuth.currentUser = fakeUser
    localStorage.clear()
    sessionStorage.clear()
    vi.mocked(tosModule.isTosCached).mockReturnValue(true)
    vi.mocked(tosModule.hasPendingWrite).mockReturnValue(false)
    vi.mocked(tosModule.checkFirestoreTos).mockResolvedValue('current')
    vi.mocked(firebaseAuthModule.signOut).mockClear()
    vi.mocked(firebaseAuthModule.signOut).mockResolvedValue(undefined)
  })

  it('path 1, user-initiated: local mode keeps the projects in memory and in spert-data', async () => {
    seed('local', '')
    const signOut = await mountSignedIn()

    await act(async () => { await signOut() })
    await act(async () => { fire(null) })   // Firebase's own null after signOut()

    expect(firebaseAuthModule.signOut).toHaveBeenCalledTimes(1)
    expect(useStorageModeStore.getState().mode).toBe('local')
    expectKept()
  })

  it('path 2, Terms mismatch on a signed-in local-mode load: keeps the projects', async () => {
    seed('local', '')
    vi.mocked(tosModule.isTosCached).mockReturnValue(false)
    vi.mocked(tosModule.checkFirestoreTos).mockResolvedValue('outdated')

    await mountSignedIn()
    await waitFor(() => { expect(firebaseAuthModule.signOut).toHaveBeenCalledTimes(1) })
    await act(async () => { fire(null) })

    expectKept()
  })

  it('path 3, externally revoked (User → null) in local mode: keeps the projects', async () => {
    seed('local', '')
    await mountSignedIn()

    await act(async () => { fire(null) })

    expectKept()
  })

  it('cloud mode: path 1 still clears the account\'s projects from memory and spert-data', async () => {
    seed('cloud', 'u1')
    const signOut = await mountSignedIn()

    await act(async () => { await signOut() })

    expect(useStorageModeStore.getState().mode).toBe('local')
    expectCleared()
  })

  it('cloud mode before the first load (no account label yet): path 1 still clears', async () => {
    seed('cloud', '')
    const signOut = await mountSignedIn()

    await act(async () => { await signOut() })

    expectCleared()
  })

  it('local mode holding a copy labelled as an account\'s cloud view: path 1 still clears', async () => {
    seed('local', 'u1')
    const signOut = await mountSignedIn()

    await act(async () => { await signOut() })

    expectCleared()
  })
})
