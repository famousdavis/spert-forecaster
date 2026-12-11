// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// T1 (ACCOUNT-CONTRACT §14; Step 1 §6 as revised by Step 1b §4, L-11; GO-STEP2 F8, L2-08): an interactive sign-in
// settles and the project list is the account's, with no further step. Asserted on the STORE's contents and on
// `spert-data`, never on what renders. The real AuthProvider, StorageProvider, sync hook, stores and router; Firebase
// Auth, the popup, the Terms record and the driver's network calls are fakes. Synthetic data only.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act, cleanup } from '@testing-library/react'
import type { FirestoreProjectDoc } from '@/shared/firebase/types'

const H = vi.hoisted(() => ({
  listener: null as null | ((u: unknown) => unknown),
  auth: { currentUser: null as null | { uid: string } },
  signOut: vi.fn(),
  popup: vi.fn(),
  load: vi.fn(),
}))

vi.mock('firebase/auth', () => ({
  onAuthStateChanged: (_a: unknown, cb: (u: unknown) => unknown) => {
    H.listener = cb
    return () => { H.listener = null }
  },
  signOut: () => H.signOut(),
}))
vi.mock('@/shared/firebase/config', () => ({ auth: H.auth, db: null, isFirebaseAvailable: true, replaceFirestore: async () => {} }))
vi.mock('@/shared/firebase/auth', () => ({ signInWithGoogle: () => H.popup(), signInWithMicrosoft: () => H.popup() }))
vi.mock('@/shared/firebase/claimPendingInvitations', () => ({ claimPendingInvitationsAndNotify: vi.fn() }))
vi.mock('@/shared/firebase/profileWrites', () => ({ writeUserProfile: vi.fn(async () => {}) }))
vi.mock('@/features/auth/lib/tos', async (orig) => ({
  ...(await orig<object>()),
  readTosAcceptance: async () => 'current',
  writeToSAcceptanceOrThrow: async () => {},
}))
vi.mock('@/features/account/hooks/useAccountSettingsRead', () => ({ useAccountSettingsRead: () => {} }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() } }))
vi.mock('@/shared/firebase/firestore-driver', async (orig) => ({
  ...(await orig<object>()),
  loadProjects: (uid: string) => H.load(uid),
  subscribeToUserProjects: () => () => {},
  saveProject: vi.fn(), saveProjectImmediate: vi.fn(), saveProjectUpdateImmediate: vi.fn(), deleteProject: vi.fn(),
  saveSettings: vi.fn(), saveProjectPrefs: vi.fn(), saveProjectOrder: vi.fn(),
}))

import { StorageProvider } from '@/shared/providers/StorageProvider'
import { useProjectStore } from '@/shared/state/project-store'
import { TOS_VERSION } from '@/features/auth/lib/tos'
import { resetPersistTargetForTests } from '../lib/persistTarget'
import { reset as resetRegistry } from '../lib/writeRegistry'
import { setGoHome } from '../lib/navigation'
import { ctx, envelope, makePage, settle, storedProjectIds, user } from './sessionHarness'
import { fakeSignOut } from './acctFake'

const B = user('uid-B')
const page = makePage(() => H.listener)
const doc = (name: string): FirestoreProjectDoc => ({
  name, unitOfMeasure: 'pts', createdAt: '2026-02-01T00:00:00.000Z', updatedAt: '2026-02-01T00:00:00.000Z',
  milestones: [], productivityAdjustments: [], sprints: [], owner: 'uid-B', members: {}, schemaVersion: 1,
} as unknown as FirestoreProjectDoc)
const ACCOUNT = new Map([['acct-1', doc('Account one')], ['acct-2', doc('Account two')], ['acct-3', doc('Account three')]])
const inStore = () => useProjectStore.getState().projects.map((p) => p.id).sort()

let answer: (m: Map<string, FirestoreProjectDoc>) => void
beforeEach(() => {
  H.signOut.mockReset().mockImplementation(fakeSignOut(() => H.listener))
  localStorage.clear()
  sessionStorage.clear()
  resetPersistTargetForTests()
  resetRegistry()
  H.auth.currentUser = null
  H.load.mockReset().mockImplementation(() => new Promise((r) => { answer = r }))
  H.popup.mockReset().mockImplementation(async () => {
    H.auth.currentUser = B
    await H.listener!(B)
    return B
  })
  setGoHome(vi.fn())
  vi.spyOn(console, 'info').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  setGoHome(null)
})

describe('T1: signing in shows the account\'s projects, with no further step', () => {
  it('a browser store of 2, an account of 3: at the settle the store holds none of the browser\'s; at the load exactly the account\'s; spert-data is unchanged', async () => {
    localStorage.setItem('spert-data', envelope(['own-1', 'own-2']))
    localStorage.setItem('spert_tos_accepted_version', TOS_VERSION)
    await page.load(false, <StorageProvider>{null}</StorageProvider>)
    expect(inStore()).toEqual(['own-1', 'own-2'])
    const before = localStorage.getItem('spert-data')

    await act(async () => { await ctx.current!.signIn('google') })
    await settle()
    // (a) The settle: signed in, the account's load asked for, and NOTHING of this browser's in the store.
    expect([ctx.current!.status, H.load.mock.calls.map((c) => c[0])]).toEqual(['signedIn', ['uid-B']])
    expect(inStore()).toEqual([])

    // (b) The account's load answers: exactly its three projects, with no click in between.
    await act(async () => { answer(new Map(ACCOUNT)) })
    await settle()
    expect([inStore(), useProjectStore.getState().cloudDataLoaded]).toEqual([['acct-1', 'acct-2', 'acct-3'], true])
    expect(localStorage.getItem('spert-data')).toBe(before)
    expect(storedProjectIds()).toEqual(['own-1', 'own-2'])
  })
})
