// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// T3 (I8; ACCOUNT-CONTRACT §14; Step 1 §6 as revised by Step 1b §4, L-05, L-27, C-05; D24 W-Q3): after an account
// load, enumerate ALL browser storage and assert that no account project id appears outside the named caches and I8's
// named exceptions, at every sign-out kind and at a cold load that settles signed out. Must-find: while signed in the
// enumerator does find the ids (in the session's diagnostics record). Positive control: an id planted in an unrelated
// key is reported. The real AuthProvider, stores, router and shared steps; Firebase is faked. Synthetic data only.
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
import { resetPersistTargetForTests } from '../lib/persistTarget'
import { reset as resetRegistry, trackWrite } from '../lib/writeRegistry'
import { setGoHome } from '../lib/navigation'
import { useAccountHeld } from '../lib/accountHeld'
import { forgetAccountSettings } from '../lib/accountSettingsRead'
import { ctx, envelope, makePage, project, settle, user } from './sessionHarness'
import { fakeSignOut } from './acctFake'

const A = user('uid-A')
const B = user('uid-B')
const page = makePage(() => H.listener)

/**
 * I8's named exceptions and the named caches, by key (Step 1b §4 T3; D24 W-Q3). `signedIn` adds the caches a live
 * session may hold: the session's diagnostics record for that account (removed at its end).
 */
const EXCEPTIONS: RegExp[] = [
  /^spert_acct:upload:/, // kept copies' and pending records (§7.1, §7.4)
  /^spert_acct:unsent:/, // held unsent changes (I3, §8.1)
  /^spert_acct:legacy:/, // legacy records (raw and settingsRaw) while they live
  /^spert_acct:dismissed:/, // dismissal flags: this browser's bookkeeping that records ids
]
const SIGNED_IN_CACHES = (uid: string): RegExp[] => [new RegExp(`^spert_acct:changelog:${uid}$`)]

/** Every key of every browser storage, outside `except`, whose key or value names any of `ids`. */
function enumerateLeaks(ids: readonly string[], except: readonly RegExp[]): string[] {
  const out: string[] = []
  for (const [area, store] of [['local', localStorage], ['session', sessionStorage]] as const) {
    for (let i = 0; i < store.length; i++) {
      const k = store.key(i)!
      if (except.some((r) => r.test(k))) continue
      const v = store.getItem(k) ?? ''
      if (ids.some((id) => k.includes(id) || v.includes(id))) out.push(`${area}:${k}`)
    }
  }
  return out.sort()
}

// The account's ids: unique to the account (never in this browser's own store).
const ACCOUNT_IDS = ['acct-7f3a-one', 'acct-7f3a-two', 'acct-7f3a-three']
const OWN = ['own-1']

/** Signed in as `u` (a restore with the hint), the account loaded, then activity on its projects. */
async function signedInWithActivity(u: User) {
  localStorage.setItem('spert_tos_accepted_version', TOS_VERSION)
  await page.load(true)
  await page.report(u)
  act(() => {
    useProjectStore.getState().replaceProjectsFromCloud(ACCOUNT_IDS.map((id) => project(id, `Account ${id}`)), [], { [ACCOUNT_IDS[0]!]: 'owner', [ACCOUNT_IDS[1]!]: 'editor', [ACCOUNT_IDS[2]!]: 'owner' })
    useProjectStore.getState().setCloudDataLoaded(true)
    useAccountHeld.setState({ readFor: u.uid })
    useProjectStore.getState().updateProject(ACCOUNT_IDS[0]!, { name: 'Renamed in the account' })
    useProjectStore.getState().addSprint({ projectId: ACCOUNT_IDS[1]!, sprintNumber: 1, sprintStartDate: '2026-02-02', sprintFinishDate: '2026-02-13', doneValue: 5, includedInForecast: true } as never)
    useSettingsStore.getState().setProjectColor(ACCOUNT_IDS[0]!, 'pink')
    useSettingsStore.getState().setProjectArchived(ACCOUNT_IDS[1]!, true)
    useProjectStore.getState().setForecastInput(ACCOUNT_IDS[0]!, 'remainingBacklog', '40' as never)
    useProjectStore.getState().deleteProject(ACCOUNT_IDS[2]!)
  })
  await settle()
}

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  resetPersistTargetForTests()
  resetRegistry()
  forgetAccountSettings()
  localStorage.setItem('spert-data', envelope(OWN))
  H.signOut.mockReset().mockImplementation(fakeSignOut(() => H.listener))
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

describe('the enumerator (its controls)', () => {
  it('must-find: signed in after an account load it FINDS the ids in the session\'s record, and nowhere outside the named caches', async () => {
    await signedInWithActivity(A)
    expect(enumerateLeaks(ACCOUNT_IDS, [])).toContain('local:spert_acct:changelog:uid-A')
    expect(enumerateLeaks(ACCOUNT_IDS, [...EXCEPTIONS, ...SIGNED_IN_CACHES('uid-A')])).toEqual([])
  })

  it('positive control: an account id planted in an unrelated key is reported, in either storage', async () => {
    await signedInWithActivity(A)
    localStorage.setItem('spert-foo', JSON.stringify({ note: ACCOUNT_IDS[1] }))
    sessionStorage.setItem('spert-bar', ACCOUNT_IDS[0]!)
    expect(enumerateLeaks(ACCOUNT_IDS, [...EXCEPTIONS, ...SIGNED_IN_CACHES('uid-A')])).toEqual(['local:spert-foo', 'session:spert-bar'])
  })

  it('this browser\'s own ids are not account ids: the browser store is never reported', async () => {
    await signedInWithActivity(A)
    expect(enumerateLeaks(OWN, [])).toEqual(['local:spert-data'])
  })
})

describe('I8: no account id outside the named exceptions after each end of a session', () => {
  it('a sign-out by choice', async () => {
    await signedInWithActivity(A)
    await act(async () => { await ctx.current!.signOutByChoice() })
    await settle()
    expect(ctx.current!.status).toBe('signedOut')
    expect(enumerateLeaks(ACCOUNT_IDS, EXCEPTIONS)).toEqual([])
  })

  it('a sign-out by choice whose unsent change is kept: the held record is a named exception, nothing else names the account', async () => {
    await signedInWithActivity(A)
    void trackWrite({ kind: 'project', projectId: ACCOUNT_IDS[0]! }, Promise.reject(new Error('offline'))).catch(() => {})
    await act(async () => { await ctx.current!.signOutByChoice() })
    await act(async () => { await ctx.current!.resolveUnsent('keep') })
    await settle()
    expect(enumerateLeaks(ACCOUNT_IDS, [])).toContain(Object.keys(localStorage).filter((k) => k.startsWith('spert_acct:unsent:uid-A:')).map((k) => `local:${k}`)[0])
    expect(enumerateLeaks(ACCOUNT_IDS, EXCEPTIONS)).toEqual([])
  })

  it('a sign-out started by the app (§8.2, the Terms changed) at the next load', async () => {
    await signedInWithActivity(A)
    localStorage.removeItem('spert_tos_accepted_version')
    H.read.mockResolvedValue('not-current')
    await page.load(true)
    await page.report(A)
    expect([ctx.current!.status, ctx.current!.notice?.kind]).toEqual(['signedOut', 'terms'])
    expect(enumerateLeaks(ACCOUNT_IDS, EXCEPTIONS)).toEqual([])
  })

  it('a sign-out not started by this page (§8.3)', async () => {
    await signedInWithActivity(A)
    await page.report(null)
    expect([ctx.current!.status, ctx.current!.notice?.kind]).toEqual(['signedOut', 'elsewhere'])
    expect(enumerateLeaks(ACCOUNT_IDS, EXCEPTIONS)).toEqual([])
  })

  it('a change of person: the first account\'s ids are nowhere but its holds, under the second person\'s session', async () => {
    await signedInWithActivity(A)
    await page.report(B)
    expect([ctx.current!.status, ctx.current!.user?.uid]).toEqual(['signedIn', 'uid-B'])
    expect(enumerateLeaks(ACCOUNT_IDS, [...EXCEPTIONS, ...SIGNED_IN_CACHES('uid-B')])).toEqual([])
  })

  it('a cold load that settles signed out (§9.3), after a session that ended while the page was closed', async () => {
    await signedInWithActivity(A)
    cleanup() // the page closes with the session live; its record and the hint stay behind
    await page.load(true)
    await page.report(null)
    expect(ctx.current!.status).toBe('signedOut')
    expect(enumerateLeaks(ACCOUNT_IDS, EXCEPTIONS)).toEqual([])
  })
})
