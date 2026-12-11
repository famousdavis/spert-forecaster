// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// FX1 (Rev-ACCT-FCPR-C -01; ACCOUNT-CONTRACT §8 step 5, I4): Firebase calls the auth listener with `null` BEFORE
// `signOut` resolves, so step 5 is the last step that may touch a store. For every sign-out kind this page runs, with the
// shared `signOut` fake in the SDK's order: this browser's `spert-data` and `spert-settings` are byte-for-byte what they
// were, the page's memory is already reset when Firebase gives the null, and a sign-out by choice does not settle from
// that null while its shared steps run. One case keeps the opposite order. The real AuthProvider, stores, router, registry
// and shared steps; Firebase is faked (the real SDK: `FX1-real-sdk.test.tsx`). Synthetic data only.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act, cleanup } from '@testing-library/react'
import type { User } from 'firebase/auth'

const H = vi.hoisted(() => ({
  listener: null as null | ((u: unknown) => unknown),
  signOut: vi.fn(),
  read: vi.fn(async (_uid: string): Promise<'current' | 'not-current' | 'unreadable'> => 'current'),
  popup: vi.fn(),
}))

vi.mock('firebase/auth', () => ({
  onAuthStateChanged: (_a: unknown, cb: (u: unknown) => unknown) => {
    H.listener = cb
    return () => { H.listener = null }
  },
  signOut: () => H.signOut(),
}))
vi.mock('@/shared/firebase/config', () => ({ auth: {}, db: null, isFirebaseAvailable: true, replaceFirestore: async () => {} }))
vi.mock('@/shared/firebase/auth', () => ({ signInWithGoogle: () => H.popup(), signInWithMicrosoft: () => H.popup() }))
vi.mock('@/shared/firebase/claimPendingInvitations', () => ({ claimPendingInvitationsAndNotify: vi.fn() }))
vi.mock('@/shared/firebase/profileWrites', () => ({ writeUserProfile: vi.fn(async () => {}) }))
vi.mock('@/features/auth/lib/tos', async (orig) => ({
  ...(await orig<object>()),
  readTosAcceptance: (uid: string) => H.read(uid),
  writeToSAcceptanceOrThrow: async () => {},
}))

import { useProjectStore } from '@/shared/state/project-store'
import { useSettingsStore } from '@/shared/state/settings-store'
import { TOS_VERSION } from '@/features/auth/lib/tos'
import { getPersistTarget, resetPersistTargetForTests, setPersistTarget } from '../lib/persistTarget'
import { useSessionStore } from '../lib/session-store'
import { reset as resetRegistry, trackWrite } from '../lib/writeRegistry'
import { useAccountHeld } from '../lib/accountHeld'
import { forgetAccountSettings } from '../lib/accountSettingsRead'
import { setGoHome } from '../lib/navigation'
import { ctx, keys, makePage, settle, user } from './sessionHarness'
import { fakeSignOut, type SignOutMoment, type SignOutOrder } from './acctFake'

const A = user('uid-A')
const B = user('uid-B')
const harness = makePage(() => H.listener)
/** A new page: its memory holds nothing of the last page's settings either (the harness resets only the projects). */
const page = {
  report: harness.report,
  async load(withHint: boolean) {
    setPersistTarget('account')
    act(() => { useSettingsStore.setState({ exportName: '', exportId: '', trialCount: 10000 } as never) })
    await harness.load(withHint)
  },
}

/** What the page holds at a moment of Firebase's `signOut`. */
interface Seen { status: string; target: string; projects: string[]; exportName: string }
const seen: Partial<Record<SignOutMoment, Seen>> = {}
const look = (): Seen => ({
  status: useSessionStore.getState().status,
  target: getPersistTarget(),
  projects: useProjectStore.getState().projects.map((p) => p.name),
  exportName: useSettingsStore.getState().exportName,
})
function useSignOutOrder(order: SignOutOrder) {
  H.signOut.mockReset().mockImplementation(fakeSignOut(() => H.listener, { order, at: (m) => { seen[m] = look() } }))
}

/** This browser's own records, as `spert-data` and `spert-settings` hold them. */
const records = () => ({ data: localStorage.getItem('spert-data'), settings: localStorage.getItem('spert-settings') })

/** This browser's own state, made by the app itself while signed out. */
async function browserOwnState() {
  localStorage.setItem('spert_tos_accepted_version', TOS_VERSION)
  await page.load(false)
  act(() => {
    const s = useSettingsStore.getState()
    s.setExportName('Browser Person')
    s.setExportId('B-1')
    s.setTrialCount(5000)
    useProjectStore.getState().addProject({ name: 'Own one', unitOfMeasure: 'pts' } as never)
    useProjectStore.getState().addProject({ name: 'Own two', unitOfMeasure: 'pts' } as never)
  })
}

/** What a person does while signed in, once the account's settings have been read. */
function accountActivity(uid: string) {
  act(() => {
    useAccountHeld.setState({ readFor: uid })
    useSettingsStore.getState().setExportName(`Account ${uid}`)
    useSettingsStore.getState().setTrialCount(50000)
    useProjectStore.getState().addProject({ name: `Account project ${uid}`, unitOfMeasure: 'pts' } as never)
  })
}

async function signIn(u: User) {
  H.popup.mockImplementationOnce(async () => { await H.listener!(u); return u })
  await act(async () => { await ctx.current!.signIn('google') })
  await settle()
}

async function signOutByChoice() {
  await act(async () => { await ctx.current!.signOutByChoice() })
  await settle()
}

/** Signed out again, this browser's own projects and settings are shown. */
function showsBrowserOwn() {
  expect([ctx.current!.status, useProjectStore.getState().projects.map((p) => p.name), useSettingsStore.getState().exportName])
    .toEqual(['signedOut', ['Own one', 'Own two'], 'Browser Person'])
}

/** §8 step 5: when Firebase gives the null, memory is already reset (nothing of the account), whatever the target. */
function resetBeforeFirebase(target: 'account' | 'browser') {
  expect(seen.notify).toEqual({ status: expect.any(String), target, projects: [], exportName: '' })
}

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  resetPersistTargetForTests()
  resetRegistry()
  forgetAccountSettings()
  delete seen.notify
  delete seen.resolve
  useSignOutOrder('sdk')
  H.read.mockReset().mockResolvedValue('current')
  H.popup.mockReset()
  setGoHome(vi.fn())
  vi.spyOn(console, 'info').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  setGoHome(null)
})

describe('a sign-out by choice (§8.1), signOut in the SDK\'s order', () => {
  it('after an interactive sign-in: the records are byte-equal, memory was reset before Firebase was told, and the null did not settle the page while the shared steps ran', async () => {
    await browserOwnState()
    const before = records()
    await signIn(A)
    accountActivity('uid-A')
    await signOutByChoice()
    expect(records()).toEqual(before)
    resetBeforeFirebase('account')
    // The null reached the page before signOut settled, and the page was still not signed out: the caller settles.
    expect([seen.resolve?.status, seen.resolve?.target]).toEqual(['signedIn', 'account'])
    showsBrowserOwn()
    expect([ctx.current!.notice, ctx.current!.announcement]).toEqual([null, 'Signed out. Showing the projects saved in this browser.'])
  })

  it('after a restore with the hint: the same', async () => {
    await browserOwnState()
    const before = records()
    await page.load(true)
    await page.report(A)
    accountActivity('uid-A')
    await signOutByChoice()
    expect(records()).toEqual(before)
    resetBeforeFirebase('account')
    expect([seen.resolve?.status, seen.resolve?.target]).toEqual(['signedIn', 'account'])
    showsBrowserOwn()
  })

  it('the opposite order (the null a task after signOut settles) is safe too', async () => {
    useSignOutOrder('after-resolve')
    await browserOwnState()
    const before = records()
    await signIn(A)
    accountActivity('uid-A')
    await signOutByChoice()
    expect(records()).toEqual(before)
    showsBrowserOwn()
    expect(ctx.current!.notice).toBeNull()
  })

  it('"Keep them in this browser and sign out" (I9): the hold is written, the records are byte-equal', async () => {
    await browserOwnState()
    const before = records()
    await signIn(A)
    accountActivity('uid-A')
    const id = useProjectStore.getState().projects[0].id
    void trackWrite({ kind: 'project', projectId: id }, Promise.reject(new Error('offline'))).catch(() => {})
    await act(async () => { await ctx.current!.signOutByChoice() })
    await act(async () => { await ctx.current!.resolveUnsent('keep') })
    await settle()
    expect(keys('spert_acct:unsent:uid-A:').length).toBe(1)
    expect(records()).toEqual(before)
    resetBeforeFirebase('account')
    showsBrowserOwn()
  })

  it('"Continue without signing in" during a restore: the records are byte-equal and shown', async () => {
    await browserOwnState()
    const before = records()
    await page.load(true)
    await act(async () => { await ctx.current!.continueWithoutSigningIn() })
    await settle()
    expect(records()).toEqual(before)
    expect([seen.resolve?.status, seen.resolve?.target]).toEqual(['restoring', 'account'])
    showsBrowserOwn()
  })
})

describe('the Terms sign-out (§8.2), signOut in the SDK\'s order', () => {
  it('at a restore with the hint: the records are byte-equal, memory reset before Firebase was told, the Terms notice', async () => {
    await browserOwnState()
    const before = records()
    await page.load(true)
    localStorage.removeItem('spert_tos_accepted_version') // nothing current is stored: the check reads the record
    H.read.mockResolvedValue('not-current')
    await page.report(A)
    expect(records()).toEqual(before)
    resetBeforeFirebase('account')
    showsBrowserOwn()
    expect(ctx.current!.notice?.kind).toBe('terms')
  })

  it('at a settle with no hint (the page shows this browser\'s store, the target is \'browser\'): the records are byte-equal and still shown', async () => {
    await browserOwnState()
    const before = records()
    await page.load(false)
    expect(getPersistTarget()).toBe('browser')
    localStorage.removeItem('spert_tos_accepted_version')
    H.read.mockResolvedValue('not-current')
    await page.report(A)
    expect(records()).toEqual(before)
    resetBeforeFirebase('browser')
    showsBrowserOwn()
    expect([ctx.current!.notice?.kind, H.signOut.mock.calls.length]).toEqual(['terms', 1])
  })

  it('an interactive sign-in never meets it: the gate is before the popup, so the check passes with no read and no signOut', async () => {
    await browserOwnState()
    const before = records()
    localStorage.removeItem('spert_tos_accepted_version')
    H.read.mockResolvedValue('not-current')
    await signIn(A)
    expect([ctx.current!.status, H.read.mock.calls.length, H.signOut.mock.calls.length]).toEqual(['signedIn', 0, 0])
    expect(records()).toEqual(before)
  })
})

describe('a change of person (§6.2), then the second person\'s sign-out by choice, signOut in the SDK\'s order', () => {
  it('A to B with no null between: the records are byte-equal throughout, and B\'s sign-out leaves them so', async () => {
    await browserOwnState()
    const before = records()
    await signIn(A)
    accountActivity('uid-A')
    await page.report(B)
    expect([ctx.current!.status, ctx.current!.user?.uid, useProjectStore.getState().projects, H.signOut.mock.calls.length])
      .toEqual(['signedIn', 'uid-B', [], 0])
    expect(records()).toEqual(before)
    accountActivity('uid-B')
    await signOutByChoice()
    expect(records()).toEqual(before)
    resetBeforeFirebase('account')
    expect([seen.resolve?.status, seen.resolve?.target]).toEqual(['signedIn', 'account'])
    showsBrowserOwn()
  })
})
