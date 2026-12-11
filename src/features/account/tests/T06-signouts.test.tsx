// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// T6 (ACCOUNT-CONTRACT §8, §6.2; Step 1 §6 as revised by Step 1b §4, C-03, C-13): the four sign-out paths and what
// each may and may not do. The paths' main cases (by choice with no §8.3 notice, the Terms notice, §8.3, a sign-out
// from elsewhere during the flush) are in `authProvider.sessions.test.tsx`; this file adds the rest of T6's list. The
// real AuthProvider, stores, router, registry and shared steps; Firebase is faked. Synthetic data only.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act, cleanup } from '@testing-library/react'

const H = vi.hoisted(() => ({
  listener: null as null | ((u: unknown) => unknown),
  signOut: vi.fn(),
  read: vi.fn(async (_uid: string): Promise<'current' | 'not-current' | 'unreadable'> => 'current'),
  write: vi.fn(async () => {}),
}))

vi.mock('firebase/auth', () => ({
  onAuthStateChanged: (_a: unknown, cb: (u: unknown) => unknown) => {
    H.listener = cb
    return () => { H.listener = null }
  },
  signOut: () => H.signOut(),
}))
vi.mock('@/shared/firebase/config', () => ({ auth: {}, db: null, isFirebaseAvailable: true, replaceFirestore: async () => {} }))
vi.mock('@/shared/firebase/auth', () => ({ signInWithGoogle: vi.fn(), signInWithMicrosoft: vi.fn() }))
vi.mock('@/shared/firebase/claimPendingInvitations', () => ({ claimPendingInvitationsAndNotify: vi.fn() }))
vi.mock('@/shared/firebase/profileWrites', () => ({ writeUserProfile: vi.fn(async () => {}) }))
vi.mock('@/features/auth/lib/tos', async (orig) => ({
  ...(await orig<object>()),
  readTosAcceptance: (uid: string) => H.read(uid),
  writeToSAcceptanceOrThrow: () => H.write(),
}))

import { useProjectStore } from '@/shared/state/project-store'
import { useForecastResultsStore } from '@/shared/state/forecast-results-store'
import { TOS_VERSION } from '@/features/auth/lib/tos'
import { resetPersistTargetForTests } from '../lib/persistTarget'
import { outstanding, reset as resetRegistry, trackWrite } from '../lib/writeRegistry'
import { setGoHome } from '../lib/navigation'
import { ctx, envelope, keys, makePage, project, settle, storedProjectIds, user } from './sessionHarness'
import { fakeSignOut } from './acctFake'

const A = user('uid-A')
const B = user('uid-B')
const page = makePage(() => H.listener)
const pendingFor = (uid: string) => JSON.stringify({ uid, version: TOS_VERSION })

/** A settled as A (a restore with the hint), with the account's projects in memory. */
async function settledA() {
  localStorage.setItem('spert_tos_accepted_version', TOS_VERSION)
  await page.load(true)
  await page.report(A)
  act(() => {
    useProjectStore.setState({ projects: [project('p1'), project('shared-1')], projectRoles: { p1: 'owner', 'shared-1': 'editor' } } as never)
    useProjectStore.getState().setCloudDataLoaded(true)
  })
}

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  resetPersistTargetForTests()
  resetRegistry()
  localStorage.setItem('spert-data', envelope(['own']))
  H.signOut.mockReset().mockImplementation(fakeSignOut(() => H.listener))
  H.read.mockReset().mockResolvedValue('current')
  H.write.mockReset().mockResolvedValue(undefined)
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

describe('§8.2: the Terms sign-out is not fired while this person\'s acceptance write is pending (K6)', () => {
  it('a record not yet written (read: not current) but a pending write of the current version for this uid: signed in, no notice, no signOut', async () => {
    localStorage.setItem('spert_acct:tosPending', pendingFor('uid-A'))
    H.read.mockResolvedValue('not-current')
    await page.load(true)
    await page.report(A)
    expect([ctx.current!.status, ctx.current!.notice, H.signOut.mock.calls.length]).toEqual(['signedIn', null, 0])
  })

  it('control: the same record with no pending write signs out with the Terms notice', async () => {
    H.read.mockResolvedValue('not-current')
    await page.load(true)
    await page.report(A)
    expect([ctx.current!.status, ctx.current!.notice?.kind, H.signOut.mock.calls.length]).toEqual(['signedOut', 'terms', 1])
  })
})

describe('§6.2: a change of person, with the second person\'s acceptance write still pending', () => {
  it('B is still signed in with the hint, the stored acceptance and B\'s pending write; A\'s edits are held for A and never left to be sent under B; no notice', async () => {
    await settledA()
    trackWrite({ kind: 'project', projectId: 'p1' }, new Promise(() => {}))
    // B signed in from another tab: the acceptance is stored and B's record write is still pending.
    localStorage.setItem('spert_acct:tosPending', pendingFor('uid-B'))
    H.read.mockResolvedValue('not-current')
    H.write.mockImplementation(() => new Promise(() => {}))
    await page.report(B)
    expect([ctx.current!.status, ctx.current!.user?.uid, ctx.current!.notice, H.signOut.mock.calls.length]).toEqual(['signedIn', 'uid-B', null, 0])
    expect([localStorage.getItem('spert_acct:hint'), localStorage.getItem('spert_tos_accepted_version'), localStorage.getItem('spert_acct:tosPending')])
      .toEqual(['1', TOS_VERSION, pendingFor('uid-B')])
    const heldForA = keys('spert_acct:unsent:uid-A:').map((k) => (JSON.parse(localStorage.getItem(k)!) as { sourceId: string }).sourceId)
    expect([heldForA, keys('spert_acct:unsent:uid-B:'), outstanding()]).toEqual([['p1'], [], []])
  })

  it('C-13: B sees none of A\'s forecast inputs, burn-up settings or results, on a project shared with both', async () => {
    await settledA()
    act(() => {
      useProjectStore.getState().setForecastInput('shared-1', 'remainingBacklog', '120' as never)
      useProjectStore.getState().setBurnUpConfig('shared-1', { distribution: 'gamma' } as never)
      useForecastResultsStore.getState().publishRecord({ scope: { projectId: 'shared-1' } } as never)
    })
    expect(Object.keys(useProjectStore.getState().forecastInputs)).toEqual(['shared-1'])
    await page.report(B)
    expect(ctx.current!.user?.uid).toBe('uid-B')
    expect([useProjectStore.getState().forecastInputs, useProjectStore.getState().burnUpConfigs, useForecastResultsStore.getState().record])
      .toEqual([{}, {}, null])
  })
})

describe('C-03: an old tab\'s write between a sign-in and a sign-out by choice is not shown signed out', () => {
  it('a v0.55.1 tab writes the account\'s view into spert-data while signed in; after the sign-out the browser store is shown empty, the view held for its account', async () => {
    await settledA()
    localStorage.setItem('spert-data', envelope(['p1', 'shared-1'], 'uid-A'))
    await act(async () => { await ctx.current!.signOutByChoice() })
    await settle()
    expect(ctx.current!.status).toBe('signedOut')
    expect([useProjectStore.getState().projects.map((p) => p.id), storedProjectIds()]).toEqual([[], []])
    const held = keys('spert_acct:legacy:uid-A:').map((k) => (JSON.parse(localStorage.getItem(k)!) as { origin: string }).origin)
    expect(held).toEqual(['later'])
  })
})

describe('a sign-out from elsewhere while I9\'s question is open closes the question (§8.3 runs)', () => {
  it('the question goes, the §8.3 notice shows, the project is held, and this page never calls signOut', async () => {
    await settledA()
    void trackWrite({ kind: 'project', projectId: 'p1' }, Promise.reject(new Error('offline'))).catch(() => {})
    let r: string | undefined
    await act(async () => { r = await ctx.current!.signOutByChoice() })
    expect([r, ctx.current!.unsent]).toEqual(['unsent', { canKeep: true, lost: false }])
    await page.report(null)
    expect([ctx.current!.unsent, ctx.current!.signingOut, ctx.current!.notice?.kind, ctx.current!.status, H.signOut.mock.calls.length])
      .toEqual([null, false, 'elsewhere', 'signedOut', 0])
    expect(keys('spert_acct:unsent:uid-A:')).toHaveLength(1)
  })
})

describe('a cold load never shows a sign-out notice', () => {
  it('with the hint, a first null report: signed out, no notice', async () => {
    await page.load(true)
    await page.report(null)
    expect([ctx.current!.status, ctx.current!.notice]).toEqual(['signedOut', null])
  })

  it('with no hint, a first null report: signed out, no notice', async () => {
    await page.load(false)
    await page.report(null)
    expect([ctx.current!.status, ctx.current!.notice]).toEqual(['signedOut', null])
  })
})
