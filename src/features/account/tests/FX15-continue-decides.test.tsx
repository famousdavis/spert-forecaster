// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// FX15 (Rev-ACCT-FCPR-C-12 case 1 = L-13): "Continue without signing in" before any auth report, with a cloud-mode store
// from before the release awaiting that report (D24 W-Q0). The page waits for auth's own answer (`authStateReady`)
// before it signs out and decides from `auth.currentUser`: the decision a reload would give, in the same page. If auth
// cannot answer (it rejects), nothing is decided: the store waits, as FX5 left it, logged.
// The real AuthProvider, AppShell, stores, router and decision; Firebase Auth faked in the SDK's order (the provider's
// listener is called before `authStateReady` resolves; `currentUser` is null until auth answers); Firestore faked.
// Synthetic data only.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act, cleanup, screen } from '@testing-library/react'

const H = vi.hoisted(() => {
  const gate = { resolve: (() => {}) as () => void, reject: (() => {}) as (e: unknown) => void }
  const auth = {
    currentUser: null as unknown,
    ready: null as Promise<void> | null,
    authStateReady: vi.fn(() => auth.ready!),
  }
  return { listener: null as null | ((u: unknown) => unknown), signOut: vi.fn(), auth, gate }
})
vi.mock('firebase/auth', () => ({
  onAuthStateChanged: (_a: unknown, cb: (u: unknown) => unknown) => {
    H.listener = cb
    return () => { H.listener = null }
  },
  signOut: () => H.signOut(),
}))
vi.mock('firebase/firestore', async () => (await import('./acctFake')).firestoreMock())
vi.mock('@/shared/firebase/config', async () => ({ ...(await import('./acctFake')).configMock(), auth: H.auth }))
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

import type { User } from 'firebase/auth'
import { AppShell } from '@/shell/components/AppShell'
import { useProjectStore } from '@/shared/state/project-store'
import { runBootPhase } from '../lib/boot'
import { resetPersistTargetForTests } from '../lib/persistTarget'
import { reset as resetRegistry } from '../lib/writeRegistry'
import { fake, fakeSignOut } from './acctFake'
import { ctx, envelope, keys, makePage, settle, storedProjectIds, user } from './sessionHarness'

const page = makePage(() => H.listener)
const X = user('uid-X')
const waiting = () => screen.queryByTestId('cloud-load-message') !== null
const shownIds = () => useProjectStore.getState().projects.map((p) => p.id)
const records = (uid: string) => keys(`spert_acct:legacy:${uid}:`).map((k) => JSON.parse(localStorage.getItem(k)!) as { origin: string; live: boolean })

/** A release-day page: a cloud-mode store awaiting auth's first report, the hint present (restoring). */
async function releaseDay(label = ''): Promise<void> {
  localStorage.setItem('spert-storage-mode', 'cloud')
  localStorage.setItem('spert-data', envelope(['own-1', 'own-2'], label))
  runBootPhase()
  await page.load(true, <AppShell />)
  expect([ctx.current!.status, waiting(), localStorage.getItem('spert_acct:legacyDecide')]).toEqual(['restoring', true, '1'])
}

/** "Continue without signing in" before any report; returns its promise, boxed (it waits for auth's answer). */
async function clickContinue(): Promise<{ done: Promise<void> }> {
  const box = { done: Promise.resolve() }
  await act(async () => { box.done = ctx.current!.continueWithoutSigningIn() })
  await settle()
  return box
}

/** Auth answers: the provider's listener first, then `authStateReady` resolves (the SDK's order). */
async function authAnswers(u: User | null, { done }: { done: Promise<void> }): Promise<void> {
  H.auth.currentUser = u
  const reported = page.report(u)
  H.gate.resolve()
  await reported
  await act(async () => { await done })
  await settle()
}

beforeEach(() => {
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })
  localStorage.clear()
  sessionStorage.clear()
  fake.reset()
  resetPersistTargetForTests()
  resetRegistry()
  H.auth.currentUser = null
  H.auth.ready = new Promise<void>((resolve, reject) => { H.gate.resolve = resolve; H.gate.reject = reject })
  H.auth.authStateReady.mockClear()
  H.signOut.mockReset().mockImplementation(fakeSignOut(() => H.listener))
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'info').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('FX15: "Continue without signing in" before any report decides from auth\'s own answer, in the same page', () => {
  it('auth answers no one: an unlabelled store is this browser\'s own, shown and writable (the decision a null report gives)', async () => {
    await releaseDay()
    const click = await clickContinue()
    // Nothing is decided at the click: the page waits for auth's answer.
    expect([localStorage.getItem('spert_acct:legacyDecide'), H.auth.authStateReady.mock.calls.length]).toEqual(['1', 1])
    await authAnswers(null, click)
    expect([ctx.current!.status, localStorage.getItem('spert_acct:legacyDecide'), waiting()]).toEqual(['signedOut', null, false])
    expect([shownIds(), keys('spert_acct:legacy:')]).toEqual([['own-1', 'own-2'], []])
    await act(async () => { useProjectStore.getState().addProject({ name: 'Mine', unitOfMeasure: 'pts' } as never) })
    expect(storedProjectIds()).toHaveLength(3)
  })

  it('auth answers no one, the store labelled for X: held for X (not live), the page shows this browser\'s empty list', async () => {
    await releaseDay('uid-X')
    await authAnswers(null, await clickContinue())
    expect([ctx.current!.status, localStorage.getItem('spert_acct:legacyDecide'), waiting(), shownIds()]).toEqual(['signedOut', null, false, []])
    expect(records('uid-X').map((r) => [r.origin, r.live])).toEqual([['boot', false]])
  })

  it('auth answers X (the session the person is ending): held for X, live; the page shows this browser\'s empty list', async () => {
    await releaseDay()
    await authAnswers(X, await clickContinue())
    expect([ctx.current!.status, localStorage.getItem('spert_acct:legacyDecide'), waiting(), shownIds()]).toEqual(['signedOut', null, false, []])
    expect(records('uid-X').map((r) => [r.origin, r.live])).toEqual([['boot', true]])
    expect(storedProjectIds()).toEqual([])
    expect(ctx.current!.user).toBeNull()
  })

  it('auth cannot answer (authStateReady rejects): nothing is decided, the store waits unshown and unwritten, logged', async () => {
    await releaseDay()
    const before = localStorage.getItem('spert-data')
    const { done } = await clickContinue()
    H.gate.reject(Object.assign(new Error('test'), { code: 'auth/internal-error' }))
    await act(async () => { await done })
    await settle()
    expect([ctx.current!.status, localStorage.getItem('spert_acct:legacyDecide'), waiting(), shownIds()]).toEqual(['signedOut', '1', true, []])
    expect([localStorage.getItem('spert-data'), keys('spert_acct:legacy:')]).toEqual([before, []])
    expect(vi.mocked(console.warn).mock.calls.some((c) => String(c[0]).includes('auth could not say who is signed in'))).toBe(true)
  })
})
