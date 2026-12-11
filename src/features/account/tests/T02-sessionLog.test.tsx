// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// T2 (I4) for the settings, the order and the diagnostics record, and D24 W-Q3 (F9): the signed-in session's record
// `spert_acct:changelog:{uid}` starts EMPTY, follows the session's structural changes, continues across a reload
// inside the session, and is removed at every sign-out kind and at a load that settles signed out (§9.3). Signing in,
// out and restoring never change this browser's own records. The real AuthProvider, stores, router and shared steps;
// Firebase Auth, the instance and the Terms record are fakes. Synthetic data only.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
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
vi.mock('@/shared/firebase/auth', () => ({ signInWithGoogle: () => H.popup('google'), signInWithMicrosoft: () => H.popup('microsoft') }))
vi.mock('@/shared/firebase/claimPendingInvitations', () => ({ claimPendingInvitationsAndNotify: vi.fn() }))
vi.mock('@/shared/firebase/profileWrites', () => ({ writeUserProfile: vi.fn(async () => {}) }))
vi.mock('@/features/auth/lib/tos', async (orig) => ({
  ...(await orig<object>()),
  readTosAcceptance: (uid: string) => H.read(uid),
  writeToSAcceptanceOrThrow: async () => {},
}))

import { AuthProvider, useAuth, type AuthContextValue } from '@/shared/providers/AuthProvider'
import { useProjectStore } from '@/shared/state/project-store'
import { useSettingsStore } from '@/shared/state/settings-store'
import { TOS_VERSION } from '@/features/auth/lib/tos'
import { resetPersistTargetForTests, setPersistTarget } from '../lib/persistTarget'
import { resetSessionForTests } from '../lib/session-store'
import { reset as resetRegistry } from '../lib/writeRegistry'
import { setGoHome } from '../lib/navigation'
import { accountHeldEditable, useAccountHeld } from '../lib/accountHeld'
import { forgetAccountSettings } from '../lib/accountSettingsRead'
import { endSession } from '../lib/sessionEnd'
import { fakeSignOut } from './acctFake'

const user = (uid: string) => ({ uid, providerData: [{ providerId: 'google.com' }], displayName: uid, email: `${uid}@example.com` }) as unknown as User
const A = user('uid-A')
const B = user('uid-B')
const LOG_A = 'spert_acct:changelog:uid-A'

const ctx: { current: AuthContextValue | null } = { current: null }
const record = (v: AuthContextValue) => { ctx.current = v }
function Probe() {
  record(useAuth())
  return null
}
const settle = () => act(async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0)) })
const report = async (u: User | null) => {
  await act(async () => { await H.listener!(u) })
  await settle()
}
const keys = (prefix: string) => Object.keys(localStorage).filter((k) => k.startsWith(prefix))
const storedLog = (k: string) => JSON.parse(localStorage.getItem(k) ?? 'null') as { op: string; entity: string }[] | null
const browserLog = () => (JSON.parse(localStorage.getItem('spert-data')!) as { state: { _changeLog: unknown[] } }).state._changeLog

/** A page load: no hint → signed out at once; with the hint → restoring. The stores re-read as a page would. */
async function load(withHint: boolean) {
  cleanup()
  // A new page's memory is empty and has no session: the old page's session is gone (endSession: nothing of it writes
  // any more), and the reset is made with the target at 'account', so it is persisted nowhere.
  endSession()
  resetSessionForTests(withHint ? 'restoring' : 'signedOut')
  setPersistTarget('account')
  useProjectStore.setState({ projects: [], sprints: [], _changeLog: [], _originRef: '' } as never)
  setPersistTarget(withHint ? 'account' : 'browser')
  await act(async () => {
    await useProjectStore.persist.rehydrate()
    await useSettingsStore.persist.rehydrate()
  })
  render(<AuthProvider><Probe /></AuthProvider>)
  await settle()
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
/** What a person does while signed in, once the account's settings have been read. */
function signedInActivity(tag: string) {
  act(() => {
    useAccountHeld.setState({ readFor: ctx.current!.user!.uid })
    const s = useSettingsStore.getState()
    s.setExportName(`Account ${tag}`)
    s.setExportId(`ACC-${tag}`)
    s.setTrialCount(50000)
    s.setDistributionsEnabled(['gamma'])
    useProjectStore.getState().addProject({ name: `Account project ${tag}`, unitOfMeasure: 'pts' } as never)
    const id = useProjectStore.getState().projects.at(-1)!.id
    s.setProjectColor(id, 'pink')
    s.setProjectArchived(id, true)
    useProjectStore.getState().reorderProjects([...useProjectStore.getState().projects.map((p) => p.id)].reverse())
  })
}

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  resetPersistTargetForTests()
  resetRegistry()
  forgetAccountSettings()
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

/** This browser's own state, made by the app itself while signed out (a post-adoption state). */
async function browserOwnState() {
  localStorage.setItem('spert_tos_accepted_version', TOS_VERSION)
  await load(false)
  act(() => {
    const s = useSettingsStore.getState()
    s.setExportName('Browser Person')
    s.setExportId('B-1')
    s.setTrialCount(5000)
    s.setSuppressLocalStorageWarning(true)
    useProjectStore.getState().addProject({ name: 'Own one', unitOfMeasure: 'pts' } as never)
    useProjectStore.getState().addProject({ name: 'Own two', unitOfMeasure: 'pts' } as never)
    const [one, two] = useProjectStore.getState().projects.map((p) => p.id)
    s.setProjectColor(one, 'blue')
    s.setProjectArchived(two, true)
    useProjectStore.getState().reorderProjects([two, one])
  })
}

/** T2's exclusions, by name (contract §14 T2; Step 1 for Forecaster). */
const EXCLUDED = [
  /^spert_tos_accepted_version$/, /^spert_acct:tosPending$/, /^spert_acct:hint$/, /^spert_acct:upload:/,
  /^spert_acct:oldMode$/, /^spert_acct:dismissed:/, /^spert_acct:lockfallback:/, /^spert_acct:changelog:/,
]
const browserRecords = () => Object.fromEntries(Object.keys(localStorage).filter((k) => !EXCLUDED.some((r) => r.test(k))).sort().map((k) => [k, localStorage.getItem(k)]))

describe('T2 (I4): sign in, out, in, out, then restore — this browser\'s own records are byte-equal', () => {
  it('the projects, the settings, the colours, the archive, the order and the diagnostics record, after activity in each session', async () => {
    await browserOwnState()
    const before = browserRecords()
    // The workspace id (deterministic workspace binding) is compared too: nothing excludes it.
    expect(Object.keys(before)).toEqual(['spert-data', 'spert-settings', 'spert-workspace-id'])

    await signIn(A)
    signedInActivity('1')
    await signOutByChoice()
    await signIn(A)
    signedInActivity('2')
    await report(null) // signed out elsewhere (§8.3)
    expect(ctx.current!.status).toBe('signedOut')
    await signIn(A)
    signedInActivity('3')
    await load(true) // a reload inside the session: the restore
    await report(A)
    expect(ctx.current!.status).toBe('signedIn')
    signedInActivity('4')
    await signOutByChoice()
    await load(false) // and a load that settles signed out
    await report(null)

    expect(browserRecords()).toEqual(before)
    expect(useSettingsStore.getState().exportName).toBe('Browser Person')
    expect(useProjectStore.getState().projects.map((p) => p.name)).toEqual(['Own two', 'Own one'])
  })
})

describe('the account\'s settings read belongs to its session', () => {
  it('read in one session, read-only again in the next until its own read (the same account)', async () => {
    await browserOwnState()
    await signIn(A)
    act(() => { useAccountHeld.setState({ readFor: 'uid-A' }) })
    expect(accountHeldEditable()).toBe(true)
    await signOutByChoice()
    expect(accountHeldEditable()).toBe(true) // signed out: this browser's own
    await signIn(A)
    expect([ctx.current!.status, accountHeldEditable()]).toEqual(['signedIn', false])
  })
})

describe('W-Q3 (F9): the signed-in session\'s diagnostics record', () => {
  it('starts EMPTY at the settle (never from this browser\'s record), follows the session\'s changes, never touches spert-data', async () => {
    await browserOwnState()
    const own = browserLog()
    expect(own.length).toBeGreaterThan(0)
    await signIn(A)
    expect([useProjectStore.getState()._changeLog, storedLog(LOG_A)]).toEqual([[], []])
    act(() => { useProjectStore.getState().addProject({ name: 'New', unitOfMeasure: 'pts' } as never) })
    const log = storedLog(LOG_A)!
    expect(log.map((e) => [e.op, e.entity])).toEqual([['add', 'project']])
    expect([useProjectStore.getState()._changeLog, browserLog()]).toEqual([log, own])
  })

  it('a reload inside the session continues its own record; the reconciliation token is this browser\'s', async () => {
    await browserOwnState()
    const origin = (JSON.parse(localStorage.getItem('spert-data')!) as { state: { _originRef: string } }).state._originRef
    await signIn(A)
    act(() => { useProjectStore.getState().addProject({ name: 'New', unitOfMeasure: 'pts' } as never) })
    const log = storedLog(LOG_A)
    await load(true)
    await report(A)
    expect([useProjectStore.getState()._changeLog, useProjectStore.getState()._originRef]).toEqual([log, origin])
  })

  const kinds: [string, () => Promise<void>][] = [
    ['by choice (§8.1)', () => signOutByChoice()],
    ['not started by this page (§8.3)', () => report(null)],
    ['a change of person (§6.2): A\'s goes, B\'s starts empty', () => report(B)],
  ]
  it.each(kinds)('removed at a sign-out %s', async (_name, end) => {
    await browserOwnState()
    await signIn(A)
    act(() => { useProjectStore.getState().addProject({ name: 'New', unitOfMeasure: 'pts' } as never) })
    expect(keys(LOG_A)).toEqual([LOG_A])
    await end()
    expect(keys(LOG_A)).toEqual([])
    if (ctx.current!.status === 'signedIn') expect([ctx.current!.user!.uid, storedLog('spert_acct:changelog:uid-B')]).toEqual(['uid-B', []])
    else expect(useProjectStore.getState()._changeLog).toEqual(browserLog())
  })

  it('removed at a sign-out started by the app (§8.2, the Terms)', async () => {
    localStorage.setItem(LOG_A, JSON.stringify([{ t: 1, op: 'add', entity: 'project', id: 'x' }]))
    localStorage.setItem('spert_acct:hint', '1')
    H.read.mockResolvedValue('not-current')
    await load(true)
    await report(A)
    expect([ctx.current!.notice?.kind, keys('spert_acct:changelog:')]).toEqual(['terms', []])
  })

  it('removed at a load that settles signed out (§9.3), every account\'s', async () => {
    localStorage.setItem(LOG_A, '[]')
    localStorage.setItem('spert_acct:changelog:uid-Z', '[]')
    localStorage.setItem('spert_acct:hint', '1')
    await load(true)
    await report(null)
    expect(keys('spert_acct:changelog:')).toEqual([])
  })

  it('a session that has ended writes nothing more to it', async () => {
    await browserOwnState()
    await signIn(A)
    await signOutByChoice()
    act(() => { useProjectStore.setState({ _changeLog: [{ t: 2, op: 'add', entity: 'project', id: 'late' }] } as never) })
    expect(keys(LOG_A)).toEqual([])
  })
})
