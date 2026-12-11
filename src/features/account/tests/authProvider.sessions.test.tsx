// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// The AuthProvider's sessions (ACCT26, BUILD-SPEC §8; ACCOUNT-CONTRACT §6, §8, §9; D24 W-Q0 with F1). Firebase Auth,
// the Firestore instance, the Terms record and the popup are fakes; the stores, the router, the decision, the
// registry and the shared steps are real. Synthetic data only.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import type { User } from 'firebase/auth'

const H = vi.hoisted(() => ({
  listener: null as null | ((u: unknown) => unknown),
  signOut: vi.fn(),
  replace: vi.fn(async () => {}),
  read: vi.fn(async (_uid: string): Promise<'current' | 'not-current' | 'unreadable'> => 'current'),
  write: vi.fn(async () => {}),
  popup: vi.fn(),
}))

vi.mock('firebase/auth', () => ({
  onAuthStateChanged: (_a: unknown, cb: (u: unknown) => unknown) => {
    H.listener = cb
    return () => { H.listener = null }
  },
  signOut: () => H.signOut(),
}))
// `authStateReady` rejects: "Continue without signing in" then decides nothing (FX15's no-answer case).
vi.mock('@/shared/firebase/config', () => ({
  auth: { currentUser: null, authStateReady: () => Promise.reject(Object.assign(new Error('test'), { code: 'auth/test-no-answer' })) },
  db: null, isFirebaseAvailable: true, replaceFirestore: () => H.replace(),
}))
vi.mock('@/shared/firebase/auth', () => ({ signInWithGoogle: () => H.popup('google'), signInWithMicrosoft: () => H.popup('microsoft') }))
vi.mock('@/shared/firebase/claimPendingInvitations', () => ({ claimPendingInvitationsAndNotify: vi.fn() }))
vi.mock('@/shared/firebase/profileWrites', () => ({ writeUserProfile: vi.fn(async () => {}) }))
vi.mock('@/features/auth/lib/tos', async (orig) => ({
  ...(await orig<object>()),
  readTosAcceptance: (uid: string) => H.read(uid),
  writeToSAcceptanceOrThrow: () => H.write(),
}))

import { AuthProvider, useAuth, type AuthContextValue } from '@/shared/providers/AuthProvider'
import { useProjectStore } from '@/shared/state/project-store'
import { useSettingsStore } from '@/shared/state/settings-store'
import { TOS_VERSION } from '@/features/auth/lib/tos'
import { getPersistTarget, resetPersistTargetForTests, setPersistTarget } from '../lib/persistTarget'
import { resetSessionForTests, useSessionStore } from '../lib/session-store'
import { reset as resetRegistry, trackWrite } from '../lib/writeRegistry'
import { setGoHome } from '../lib/navigation'
import { endSession } from '../lib/sessionEnd'
import type { Project } from '@/shared/types'
import { fakeSignOut } from './acctFake'

const A = { uid: 'uid-A', providerData: [{ providerId: 'google.com' }], displayName: 'Ada', email: 'a@example.com' } as unknown as User
const B = { uid: 'uid-B', providerData: [{ providerId: 'google.com' }], displayName: 'Bea', email: 'b@example.com' } as unknown as User
const T = '2026-01-01T00:00:00.000Z'
const project = (id: string): Project => ({ id, name: `P-${id}`, unitOfMeasure: 'pts', createdAt: T, updatedAt: T } as Project)
const envelope = (ids: string[], cloudAccountId = '') =>
  JSON.stringify({ state: { projects: ids.map(project), sprints: [], _originRef: 'o-1', _changeLog: [], cloudAccountId }, version: 0 })

const ctx: { current: AuthContextValue | null } = { current: null }
const record = (v: AuthContextValue) => { ctx.current = v }
function Probe() {
  record(useAuth())
  return null
}
const goHome = vi.fn()

/** Let every queued timer and promise run (the auth chain, rehydration, the null echo of a sign-out). */
const settle = () => act(async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0)) })
const report = async (u: User | null) => {
  await act(async () => { await H.listener!(u) })
  await settle()
}
const keys = (prefix: string) => Object.keys(localStorage).filter((k) => k.startsWith(prefix))

/** A page with the hint: the session restores (target 'account', status restoring). */
async function restorePage() {
  localStorage.setItem('spert_acct:hint', '1')
  setPersistTarget('account')
  resetSessionForTests('restoring')
  render(<AuthProvider><Probe /></AuthProvider>)
  await settle()
}
/** A page with no hint: signed out at once (target 'browser'). */
async function signedOutPage() {
  setPersistTarget('browser')
  resetSessionForTests('signedOut')
  await act(async () => { await useProjectStore.persist.rehydrate() })
  render(<AuthProvider><Probe /></AuthProvider>)
  await settle()
}

beforeEach(() => {
  endSession() // each test is a new page: nothing of an earlier test's session writes any more
  localStorage.clear()
  sessionStorage.clear()
  resetPersistTargetForTests()
  resetRegistry()
  useProjectStore.setState({ projects: [], sprints: [], projectRoles: {}, cloudDataLoaded: false, _originRef: 'o-1' } as never)
  H.signOut.mockReset().mockImplementation(fakeSignOut(() => H.listener))
  H.replace.mockClear()
  H.read.mockReset().mockResolvedValue('current')
  H.write.mockReset().mockResolvedValue(undefined)
  H.popup.mockReset()
  goHome.mockClear()
  setGoHome(goHome)
  vi.spyOn(console, 'info').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  setGoHome(null)
})

describe('restoring (§9.1) and the load that settles signed out (§9.3)', () => {
  it('a restore with the hint settles signed in and runs none of the becoming-signed-in steps (known-bad: the reset ran)', async () => {
    localStorage.setItem('spert_tos_accepted_version', TOS_VERSION)
    await restorePage()
    expect(ctx.current!.status).toBe('restoring')
    await report(A)
    expect([ctx.current!.status, ctx.current!.user?.uid, getPersistTarget(), localStorage.getItem('spert_acct:hint'), goHome.mock.calls.length])
      .toEqual(['signedIn', 'uid-A', 'account', '1', 0])
    expect(ctx.current!.settledByRestoreWithHint).toBe(true)
  })

  it('a first null report removes the hint, the acceptance, tosPending and every session log, and shows the browser\'s store', async () => {
    localStorage.setItem('spert_tos_accepted_version', TOS_VERSION)
    localStorage.setItem('spert_acct:tosPending', '*')
    localStorage.setItem('spert_acct:changelog:uid-Z', '[]')
    localStorage.setItem('spert-data', envelope(['p1']))
    await restorePage()
    await report(null)
    expect([keys('spert_acct:hint'), keys('spert_acct:tosPending'), keys('spert_acct:changelog:'), localStorage.getItem('spert_tos_accepted_version')])
      .toEqual([[], [], [], null])
    expect([ctx.current!.status, getPersistTarget(), useProjectStore.getState().projects.map((p) => p.id)]).toEqual(['signedOut', 'browser', ['p1']])
  })

  it('O8: a Terms record that cannot be read lets the person through (known-bad: fail closed)', async () => {
    H.read.mockResolvedValue('unreadable')
    await restorePage()
    await report(A)
    expect([ctx.current!.status, H.signOut.mock.calls.length]).toEqual(['signedIn', 0])
  })

  it('C1: a restore the person ends while the Terms are read never settles (known-bad: the late read settles it)', async () => {
    let release!: (v: 'current') => void
    H.read.mockImplementation(() => new Promise((r) => { release = r }))
    await restorePage()
    const handled = H.listener!(A) as Promise<void>
    await settle()
    await act(async () => { await ctx.current!.continueWithoutSigningIn() })
    release('current')
    await act(async () => { await handled })
    await settle()
    // Target 'browser': the late read must not run the becoming-signed-in steps for an ended session either.
    // One trip to the Projects tab (the sign-out's): the ended session ran none of the becoming-signed-in steps.
    expect([ctx.current!.status, localStorage.getItem('spert_acct:hint'), useSessionStore.getState().uid, getPersistTarget(), goHome.mock.calls.length])
      .toEqual(['signedOut', null, null, 'browser', 1])
  })
})

describe('D24 W-Q0 with F1: auth\'s first report decides a v0.55.1 cloud-mode store', () => {
  const cloudStore = () => {
    localStorage.setItem('spert_acct:legacyDecide', '1')
    localStorage.setItem('spert-data', envelope(['a1', 'a2']))
  }

  it('no user reported: the store becomes this browser\'s own, shown as v0.55.1 showed it', async () => {
    cloudStore()
    await restorePage()
    await report(null)
    expect([useProjectStore.getState().projects.map((p) => p.id), keys('spert_acct:legacy:'), localStorage.getItem('spert-storage-mode')])
      .toEqual([['a1', 'a2'], [], 'local'])
  })

  it('F1: a Terms sign-out at the first load leaves the view held for its account, never the browser\'s (asserted on spert-data)', async () => {
    cloudStore()
    H.read.mockResolvedValue('not-current')
    await restorePage()
    await report(A)
    const stored = JSON.parse(localStorage.getItem('spert-data')!) as { state: { projects: unknown[] } }
    expect([stored.state.projects, keys('spert_acct:legacy:uid-A:').length, useProjectStore.getState().projects]).toEqual([[], 1, []])
    expect([ctx.current!.status, ctx.current!.notice?.kind, H.signOut.mock.calls.length, H.replace.mock.calls.length]).toEqual(['signedOut', 'terms', 1, 1])
  })

  it('F1: "Continue without signing in" before any report, auth unable to answer, leaves the store undecided, unshown and unwritten', async () => {
    cloudStore()
    const before = localStorage.getItem('spert-data')
    await restorePage()
    await act(async () => { await ctx.current!.continueWithoutSigningIn() })
    await settle()
    expect([localStorage.getItem('spert-data') === before, localStorage.getItem('spert_acct:legacyDecide'), useProjectStore.getState().projects])
      .toEqual([true, '1', []])
  })
})

describe('the three sign-outs (§8) and a change of person (§6.2)', () => {
  async function settledA() {
    localStorage.setItem('spert_tos_accepted_version', TOS_VERSION)
    localStorage.setItem('spert-data', envelope(['own']))
    await restorePage()
    await report(A)
    act(() => { useProjectStore.setState({ projects: [project('p1'), project('p2')], projectRoles: { p1: 'owner', p2: 'editor' } } as never) })
  }

  it('§8.3, not started by this page: holds the unsettled project for its account, says so, no signOut call', async () => {
    await settledA()
    trackWrite({ kind: 'project', projectId: 'p2' }, new Promise(() => {}))
    await report(null)
    const held = keys('spert_acct:unsent:uid-A:').map((k) => JSON.parse(localStorage.getItem(k)!) as { sourceId: string; shared: boolean })
    expect(held.map((r) => [r.sourceId, r.shared])).toEqual([['p2', true]])
    expect([ctx.current!.notice, H.signOut.mock.calls.length, localStorage.getItem('spert_acct:hint')]).toEqual([{ kind: 'elsewhere', held: true, lost: false }, 0, null])
    expect([getPersistTarget(), useProjectStore.getState().projects.map((p) => p.id), goHome.mock.calls.length > 0]).toEqual(['browser', ['own'], true])
  })

  it('by choice, nothing pending: the shared steps, the announcement, this browser\'s projects back; its own echo is no §8.3', async () => {
    await settledA()
    localStorage.setItem('spert_acct:changelog:uid-A', '[]')
    localStorage.setItem('spert_acct:tosPending', JSON.stringify({ uid: 'uid-A', version: TOS_VERSION }))
    let r: string | undefined
    await act(async () => { r = await ctx.current!.signOutByChoice() })
    await settle()
    expect([r, ctx.current!.notice, ctx.current!.announcement]).toEqual(['done', null, 'Signed out. Showing the projects saved in this browser.'])
    expect([keys('spert_acct:hint'), keys('spert_acct:tosPending'), keys('spert_acct:changelog:'), localStorage.getItem('spert_tos_accepted_version')]).toEqual([[], [], [], null])
    expect([H.replace.mock.calls.length, H.signOut.mock.calls.length, useProjectStore.getState().projects.map((p) => p.id)]).toEqual([1, 1, ['own']])
  })

  it('the announcement is cleared at the next signed-in settle, so a second sign-out by choice changes the live region again', async () => {
    await settledA()
    await act(async () => { await ctx.current!.signOutByChoice() })
    await settle()
    expect(ctx.current!.announcement).not.toBeNull()
    await report(A)
    expect([ctx.current!.status, ctx.current!.announcement]).toEqual(['signedIn', null])
  })

  it('by choice with a failed write: I9\'s question, and "Keep" holds the project for the account (I3)', async () => {
    await settledA()
    void trackWrite({ kind: 'project', projectId: 'p1' }, Promise.reject(new Error('offline'))).catch(() => {})
    let r: string | undefined
    await act(async () => { r = await ctx.current!.signOutByChoice() })
    expect([r, ctx.current!.unsent]).toEqual(['unsent', { canKeep: true, lost: false }])
    await act(async () => { await ctx.current!.resolveUnsent('keep') })
    await settle()
    expect(keys('spert_acct:unsent:uid-A:').map((k) => (JSON.parse(localStorage.getItem(k)!) as { sourceId: string }).sourceId)).toEqual(['p1'])
    expect(ctx.current!.status).toBe('signedOut')
  })

  it('a sign-out from elsewhere DURING the flush is §8.3: it holds, says so, and the flush gives up (v0.62.1; known-bad: the reason recorded early)', async () => {
    await settledA()
    trackWrite({ kind: 'project', projectId: 'p1' }, new Promise(() => {}))
    let r: Promise<'done' | 'unsent'> | undefined
    await act(async () => { r = ctx.current!.signOutByChoice() })
    await report(null)
    await act(async () => { await r })
    expect([await r, ctx.current!.notice?.kind, H.signOut.mock.calls.length, keys('spert_acct:unsent:uid-A:').length]).toEqual(['done', 'elsewhere', 0, 1])
  })

  it('a change of person: A\'s writes held for A, steps 1–3 and the instance only — B keeps the hint and the acceptance (C-13)', async () => {
    await settledA()
    sessionStorage.setItem('spert_invite_token', 'tok')
    trackWrite({ kind: 'create', projectId: 'p1' }, new Promise(() => {}))
    H.read.mockResolvedValue('unreadable') // so only the kept acceptance can pass B's Terms check without a read
    await report(B)
    expect(keys('spert_acct:unsent:uid-A:').length).toBe(1)
    expect([ctx.current!.status, ctx.current!.user?.uid, localStorage.getItem('spert_acct:hint'), localStorage.getItem('spert_tos_accepted_version')])
      .toEqual(['signedIn', 'uid-B', '1', TOS_VERSION])
    expect([H.signOut.mock.calls.length, H.replace.mock.calls.length, sessionStorage.getItem('spert_invite_token'), useProjectStore.getState().projects]).toEqual([0, 1, null, []])
  })
})

describe('signing in from this browser (§6.2) and D22', () => {
  it('an interactive sign-in switches the target BEFORE the reset: spert-data is untouched, memory is empty, tosPending names the uid', async () => {
    localStorage.setItem('spert-data', envelope(['own']))
    localStorage.setItem('spert_tos_accepted_version', TOS_VERSION)
    await signedOutPage()
    expect(useProjectStore.getState().projects.map((p) => p.id)).toEqual(['own'])
    const before = localStorage.getItem('spert-data')
    H.popup.mockImplementation(async () => { await H.listener!(B); return B })
    await act(async () => { await ctx.current!.signIn('google') })
    await settle()
    expect([localStorage.getItem('spert-data') === before, useProjectStore.getState().projects, getPersistTarget(), ctx.current!.status]).toEqual([true, [], 'account', 'signedIn'])
    expect([JSON.parse(localStorage.getItem('spert_acct:tosPending') ?? 'null'), H.write.mock.calls.length, ctx.current!.interactiveSignIns]).toEqual([null, 1, 1])
    expect(useSettingsStore.getState().exportName).toBe('')
  })

  it('§6.2 order: the target is already \'account\' when the in-memory reset runs (re-run of step1 M1; the reset guard alone hides the old order)', async () => {
    localStorage.setItem('spert-data', envelope(['own']))
    localStorage.setItem('spert_tos_accepted_version', TOS_VERSION)
    await signedOutPage()
    const targetAtReset: unknown[] = []
    const unsubscribe = useProjectStore.subscribe((s, prev) => {
      if (prev.projects.length > 0 && s.projects.length === 0) targetAtReset.push(getPersistTarget())
    })
    H.popup.mockImplementation(async () => { await H.listener!(B); return B })
    await act(async () => { await ctx.current!.signIn('google') })
    await settle()
    unsubscribe()
    expect([targetAtReset, ctx.current!.status]).toEqual([['account'], 'signedIn'])
  })

  it('D22: a popup that closes forgets the stored acceptance and returns its code', async () => {
    localStorage.setItem('spert_tos_accepted_version', TOS_VERSION)
    await signedOutPage()
    H.popup.mockRejectedValue(Object.assign(new Error('closed'), { code: 'auth/popup-closed-by-user' }))
    let r: unknown
    await act(async () => { r = await ctx.current!.signIn('google') })
    expect([r, localStorage.getItem('spert_tos_accepted_version')]).toEqual([expect.objectContaining({ ok: false, code: 'auth/popup-closed-by-user' }), null])
  })
})
