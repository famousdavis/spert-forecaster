// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// FX5 (Rev-ACCT-FCPR-C §2.3): "Continue without signing in" before any auth report, with a cloud-mode store from before
// the release awaiting that report (D24 W-Q0). The store stays held (unshown, unwritten), so the page never offers an
// editable list whose writes the router would drop: the project tabs show the waiting body, the toolbar's New Project
// and Import stay disabled, and imports are refused. When auth then reports the session the person ended, the store is
// decided (held for that account), read again, and the page shows this browser's own list, which takes writes.
// Since FX15 the click waits for auth's own answer and decides from it (FX15-continue-decides.test.tsx); the store stays
// awaiting after the click only when auth cannot answer (`authStateReady` rejects), the state this file holds.
// The real AuthProvider, AppShell, stores, router and decision; Firebase Auth and Firestore faked. Synthetic data only.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act, cleanup, screen } from '@testing-library/react'

const H = vi.hoisted(() => ({ listener: null as null | ((u: unknown) => unknown), signOut: vi.fn() }))
vi.mock('firebase/auth', () => ({
  onAuthStateChanged: (_a: unknown, cb: (u: unknown) => unknown) => {
    H.listener = cb
    return () => { H.listener = null }
  },
  signOut: () => H.signOut(),
}))
vi.mock('firebase/firestore', async () => (await import('./acctFake')).firestoreMock())
vi.mock('@/shared/firebase/config', async () => ({
  ...(await import('./acctFake')).configMock(),
  auth: { currentUser: null, authStateReady: () => Promise.reject(Object.assign(new Error('test'), { code: 'auth/test-no-answer' })) },
}))
vi.mock('@/shared/firebase/auth', () => ({ signInWithGoogle: vi.fn(), signInWithMicrosoft: vi.fn() }))
vi.mock('@/shared/firebase/claimPendingInvitations', () => ({ claimPendingInvitationsAndNotify: vi.fn() }))
vi.mock('@/shared/firebase/profileWrites', () => ({ writeUserProfile: vi.fn(async () => {}) }))
vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(''),
}))
vi.mock('@/features/auth/hooks/useInvitationLanding', () => ({
  useInvitationLanding: () => ({ state: 'idle', claimedNames: [], claimedElsewhereApps: [], failureMessage: null, dismiss: vi.fn() }),
}))

import { AppShell } from '@/shell/components/AppShell'
import { useProjectStore } from '@/shared/state/project-store'
import { runBootPhase } from '../lib/boot'
import { importsReady, accountLoadOf } from '../lib/session-store'
import { browserProjectsUnread, resetPersistTargetForTests } from '../lib/persistTarget'
import { reset as resetRegistry } from '../lib/writeRegistry'
import { fake, fakeSignOut } from './acctFake'
import { ctx, envelope, makePage, storedProjectIds, user } from './sessionHarness'

const page = makePage(() => H.listener)
const A = user('uid-A')
const waiting = () => screen.queryByTestId('cloud-load-message') !== null
const button = (name: string) => screen.getAllByRole('button', { name }).find((b) => b.closest('main') !== null) as HTMLButtonElement

beforeEach(() => {
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })
  localStorage.clear()
  sessionStorage.clear()
  fake.reset()
  resetPersistTargetForTests()
  resetRegistry()
  H.signOut.mockReset().mockImplementation(fakeSignOut(() => H.listener))
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'info').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('FX5: "Continue without signing in" before any auth report, the store awaiting that report', () => {
  it('the project tabs wait (no editable list), imports are refused, and the stored projects are untouched', async () => {
    localStorage.setItem('spert-storage-mode', 'cloud')
    localStorage.setItem('spert-data', envelope(['own-1', 'own-2']))
    runBootPhase()
    const before = localStorage.getItem('spert-data')
    await page.load(true, <AppShell />)
    expect([ctx.current!.status, waiting()]).toEqual(['restoring', true])

    await act(async () => { await ctx.current!.continueWithoutSigningIn() })
    expect([ctx.current!.status, localStorage.getItem('spert_acct:legacyDecide')]).toEqual(['signedOut', '1'])
    // The waiting body, not the empty list (the Welcome panel) the router would drop writes from.
    expect([waiting(), screen.queryByText(/Welcome to SPERT/)]).toEqual([true, null])
    expect([button('New Project').disabled, button('Import projects from JSON').disabled]).toEqual([true, true])
    expect(importsReady('signedOut', accountLoadOf(useProjectStore.getState()), browserProjectsUnread())).toBe(false)
    expect(localStorage.getItem('spert-data')).toBe(before)
  })

  it('auth then reports the ended session: the store is held for that account, read again, and the list takes writes', async () => {
    localStorage.setItem('spert-storage-mode', 'cloud')
    localStorage.setItem('spert-data', envelope(['acct-1']))
    runBootPhase()
    await page.load(true, <AppShell />)
    await act(async () => { await ctx.current!.continueWithoutSigningIn() })
    expect(waiting()).toBe(true)

    await page.report(A) // the restore completes: decided for A (held), then ended by this page (§9.1)
    expect([ctx.current!.status, localStorage.getItem('spert_acct:legacyDecide'), waiting()]).toEqual(['signedOut', null, false])
    expect(Object.keys(localStorage).filter((k) => k.startsWith('spert_acct:legacy:uid-A:'))).toHaveLength(1)
    await act(async () => { useProjectStore.getState().addProject({ name: 'Mine', unitOfMeasure: 'pts' } as never) })
    expect(storedProjectIds()).toHaveLength(1)
  })
})
