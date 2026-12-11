// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// T9 (ACCOUNT-CONTRACT §6.2 "No page reload, anywhere in this contract"; Step 1 §6): `window.location` is replaced
// (MSB's precedent) and every account flow runs through the real AuthProvider: no reload, assign or replace, and no
// write to `href`. Firebase is faked. Synthetic data only.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act, cleanup } from '@testing-library/react'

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
import { TOS_VERSION } from '@/features/auth/lib/tos'
import { resetPersistTargetForTests } from '../lib/persistTarget'
import { reset as resetRegistry, trackWrite } from '../lib/writeRegistry'
import { setGoHome } from '../lib/navigation'
import { ctx, envelope, makePage, project, settle, user } from './sessionHarness'
import { fakeSignOut } from './acctFake'

const A = user('uid-A')
const B = user('uid-B')
const page = makePage(() => H.listener)

const nav = { reload: vi.fn(), assign: vi.fn(), replace: vi.fn(), hrefWrites: [] as string[] }
const original = window.location
function replaceLocation() {
  const fake = {
    ...Object.fromEntries(['origin', 'protocol', 'host', 'hostname', 'port', 'pathname', 'search', 'hash'].map((k) => [k, (original as unknown as Record<string, string>)[k]])),
    reload: nav.reload, assign: nav.assign, replace: nav.replace,
    get href() { return original.href },
    set href(v: string) { nav.hrefWrites.push(v) },
    toString: () => original.href,
  }
  Object.defineProperty(window, 'location', { configurable: true, value: fake })
}
const navigations = () => [nav.reload.mock.calls.length, nav.assign.mock.calls.length, nav.replace.mock.calls.length, nav.hrefWrites.length]

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  resetPersistTargetForTests()
  resetRegistry()
  localStorage.setItem('spert-data', envelope(['own']))
  localStorage.setItem('spert_tos_accepted_version', TOS_VERSION)
  nav.reload.mockReset(); nav.assign.mockReset(); nav.replace.mockReset(); nav.hrefWrites = []
  replaceLocation()
  H.signOut.mockReset().mockImplementation(fakeSignOut(() => H.listener))
  H.read.mockReset().mockResolvedValue('current')
  H.popup.mockReset().mockImplementation(async () => { await H.listener!(A); return A })
  setGoHome(vi.fn())
  vi.spyOn(console, 'info').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  cleanup()
  Object.defineProperty(window, 'location', { configurable: true, value: original })
  vi.restoreAllMocks()
  setGoHome(null)
})

async function restoredA() {
  await page.load(true)
  await page.report(A)
  act(() => { useProjectStore.setState({ projects: [project('p1')], projectRoles: { p1: 'owner' } } as never) })
}

describe('T9: no flow reloads or navigates the page', () => {
  it('the replacement is live: a call through window.location is counted (control)', () => {
    window.location.reload()
    expect(navigations()).toEqual([1, 0, 0, 0])
  })

  it('an interactive sign-in, then a sign-out by choice', async () => {
    await page.load(false)
    await act(async () => { await ctx.current!.signIn('google') })
    await settle()
    expect(ctx.current!.status).toBe('signedIn')
    await act(async () => { await ctx.current!.signOutByChoice() })
    await settle()
    expect([ctx.current!.status, navigations()]).toEqual(['signedOut', [0, 0, 0, 0]])
  })

  it('a restore, a sign-out by choice with an unsent change kept', async () => {
    await restoredA()
    void trackWrite({ kind: 'project', projectId: 'p1' }, Promise.reject(new Error('offline'))).catch(() => {})
    await act(async () => { await ctx.current!.signOutByChoice() })
    await act(async () => { await ctx.current!.resolveUnsent('keep') })
    await settle()
    expect([ctx.current!.status, navigations()]).toEqual(['signedOut', [0, 0, 0, 0]])
  })

  it('a change of person, then a sign-out from elsewhere (§8.3)', async () => {
    await restoredA()
    await page.report(B)
    expect(ctx.current!.user?.uid).toBe('uid-B')
    await page.report(null)
    expect([ctx.current!.status, navigations()]).toEqual(['signedOut', [0, 0, 0, 0]])
  })

  it('a Terms sign-out (§8.2), and "Continue without signing in" (§9.1)', async () => {
    localStorage.removeItem('spert_tos_accepted_version')
    H.read.mockResolvedValue('not-current')
    await page.load(true)
    await page.report(A)
    expect(ctx.current!.notice?.kind).toBe('terms')
    await page.load(true)
    await act(async () => { await ctx.current!.continueWithoutSigningIn() })
    await settle()
    expect([ctx.current!.status, navigations()]).toEqual(['signedOut', [0, 0, 0, 0]])
  })
})
