// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// FX4 (Rev-ACCT-FCPR-L -04): with no Firebase in the build (`auth` null), the provider's mount is auth's first report.
// A cloud-mode store left by v0.55.1 hydrates unshown while it awaits that decision; once decided this browser's own,
// it is read again before it is shown, so its projects show and the first edit is written over them, not over an
// empty copy. The router, the stores, the decision and the provider are real. Synthetic data only.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { cleanup } from '@testing-library/react'

vi.mock('firebase/auth', () => ({ onAuthStateChanged: vi.fn(), signOut: vi.fn() }))
vi.mock('firebase/firestore', async () => (await import('./acctFake')).firestoreMock())
vi.mock('@/shared/firebase/config', async () => (await import('./acctFake')).configMock()) // auth: null
vi.mock('@/shared/firebase/auth', () => ({ signInWithGoogle: vi.fn(), signInWithMicrosoft: vi.fn() }))
vi.mock('@/shared/firebase/claimPendingInvitations', () => ({ claimPendingInvitationsAndNotify: vi.fn() }))
vi.mock('@/shared/firebase/profileWrites', () => ({ writeUserProfile: vi.fn(async () => {}) }))

import { useProjectStore } from '@/shared/state/project-store'
import { runBootPhase } from '../lib/boot'
import { resetPersistTargetForTests } from '../lib/persistTarget'
import { ctx, envelope, makePage, storedProjectIds } from './sessionHarness'

const page = makePage(() => null)
const inStore = () => useProjectStore.getState().projects.map((p) => p.id)

beforeEach(() => {
  localStorage.clear()
  resetPersistTargetForTests()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('FX4: no Firebase, a cloud-mode store from before the release', () => {
  it('decided this browser\'s own at the mount: its projects show, and the first edit keeps them', async () => {
    localStorage.setItem('spert-storage-mode', 'cloud')
    localStorage.setItem('spert-data', envelope(['own-1', 'own-2']))
    runBootPhase()
    expect(localStorage.getItem('spert_acct:legacyDecide')).toBe('1')
    await page.load(false)
    const shown = inStore()
    useProjectStore.getState().addProject({ name: 'First edit', unitOfMeasure: 'pts' } as never)
    // The stored copy first: the edit is written over the decided store, never over an empty copy of it.
    expect(storedProjectIds().slice(0, 2)).toEqual(['own-1', 'own-2'])
    expect(storedProjectIds()).toHaveLength(3)
    expect([ctx.current!.status, localStorage.getItem('spert_acct:legacyDecide'), shown]).toEqual(['signedOut', null, ['own-1', 'own-2']])
  })

  it('a labelled one is held for its account (FX3): nothing of it shows, and the first edit writes over the empty browser store only', async () => {
    localStorage.setItem('spert-storage-mode', 'cloud')
    localStorage.setItem('spert-data', envelope(['acct-1'], 'uid-A'))
    runBootPhase()
    await page.load(false)
    expect(inStore()).toEqual([])
    useProjectStore.getState().addProject({ name: 'First edit', unitOfMeasure: 'pts' } as never)
    expect(storedProjectIds()).toHaveLength(1)
    expect(Object.keys(localStorage).filter((k) => k.startsWith('spert_acct:legacy:uid-A:'))).toHaveLength(1)
  })

  it('control: a local-mode browser (nothing awaits a decision) shows its projects as stored', async () => {
    localStorage.setItem('spert-data', envelope(['own']))
    runBootPhase()
    await page.load(false)
    expect(inStore()).toEqual(['own'])
  })
})
