// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// The December 31, 2026 editions of the Terms of Service and Privacy Policy, through the REAL AuthProvider, Terms
// module and Account dialog. Firebase Auth, the popup and Firestore are fakes. The version strings are written out on
// purpose: importing TOS_VERSION would make every case pass whatever the constant said. Synthetic data only.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

type Rec = Record<string, unknown>
const H = vi.hoisted(() => ({
  listener: null as null | ((u: unknown) => unknown),
  signOut: vi.fn(),
  popup: vi.fn(),
  /** The person's acceptance record on the server, or null when there is none. */
  record: null as Record<string, unknown> | null,
  /** Every write to that record: the data and the options. */
  writes: [] as { data: Record<string, unknown>; options: unknown }[],
  /** The record cannot be read (offline). */
  unreadable: false,
}))

vi.mock('firebase/auth', () => ({
  onAuthStateChanged: (_a: unknown, cb: (u: unknown) => unknown) => {
    H.listener = cb
    return () => { H.listener = null }
  },
  signOut: () => H.signOut(),
}))
vi.mock('firebase/firestore', () => ({
  doc: (_db: unknown, col: string, id: string) => ({ path: `${col}/${id}` }),
  getDoc: async (ref: { path: string }) => {
    if (ref.path !== 'users/uid-A') throw new Error(`unexpected read of ${ref.path}`)
    if (H.unreadable) throw new Error('unavailable')
    return { exists: () => H.record !== null, data: () => H.record }
  },
  setDoc: async (ref: { path: string }, data: Rec, options?: unknown) => {
    if (ref.path !== 'users/uid-A') throw new Error(`unexpected write of ${ref.path}`)
    H.writes.push({ data, options })
    H.record = { ...(options ? H.record : null), ...data }
  },
  serverTimestamp: () => 'ts',
}))
vi.mock('@/shared/firebase/config', () => ({ auth: {}, db: { fake: true }, isFirebaseAvailable: true, replaceFirestore: async () => {} }))
vi.mock('@/shared/firebase/auth', () => ({ signInWithGoogle: () => H.popup('google'), signInWithMicrosoft: () => H.popup('microsoft') }))
vi.mock('@/shared/firebase/claimPendingInvitations', () => ({ claimPendingInvitationsAndNotify: vi.fn() }))
vi.mock('@/shared/firebase/profileWrites', () => ({ writeUserProfile: vi.fn(async () => {}) }))

import { act, cleanup, fireEvent, screen, within } from '@testing-library/react'
import { AccountDialog } from '../components/AccountDialog'
import { resetPersistTargetForTests } from '../lib/persistTarget'
import { reset as resetRegistry } from '../lib/writeRegistry'
import { setCandidates } from '../lib/candidates'
import { setGoHome } from '../lib/navigation'
import { ctx, makePage, settle, user } from './sessionHarness'
import { fakeSignOut } from './acctFake'

const OLD = '10-26-2026'
const NEW = '12-31-2026'
const STORED = 'spert_tos_accepted_version'
/** The note that an acceptance given here is still to be written to the record: whose it is, and of which edition. */
const OWED = 'spert_acct:tosPending'
const A = user('uid-A')
const page = makePage(() => H.listener)
const terms = () => screen.queryByRole('dialog', { name: 'Enable Cloud Storage' })
/** An acceptance already on record, with the app and the date it was first given in. */
const onRecord = (version: string): Rec =>
  ({ acceptedAt: 'then', tosVersion: version, privacyPolicyVersion: version, appId: 'first-app', authProvider: 'google.com' })

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_FIREBASE_API_KEY', 'k')
  vi.stubEnv('NEXT_PUBLIC_FIREBASE_PROJECT_ID', 'p')
  localStorage.clear()
  sessionStorage.clear()
  resetPersistTargetForTests()
  resetRegistry()
  setCandidates(null)
  H.record = null
  H.writes = []
  H.unreadable = false
  H.signOut.mockReset().mockImplementation(fakeSignOut(() => H.listener))
  // The popup reports the person to the listener before it resolves, as Firebase does.
  H.popup.mockReset().mockImplementation(async () => { void H.listener!(A); return A })
  setGoHome(() => {})
  vi.spyOn(console, 'info').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  setGoHome(null)
})

const accountWindow = <AccountDialog open onClose={() => {}} returnFocusTo={() => null} />

/** Open the app in a browser where this person was signed in, with the Account window (it holds the Terms window) open. */
async function openSignedIn(stored: string | null) {
  if (stored !== null) localStorage.setItem(STORED, stored)
  await page.load(true, accountWindow)
  await page.report(A)
}

/** Open the Account dialog signed out and choose Google. */
async function chooseGoogle() {
  await page.load(false, accountWindow)
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /google/i })) })
  await settle()
}
async function acceptTerms() {
  const d = within(terms()!)
  await act(async () => { fireEvent.click(d.getByRole('checkbox')) })
  await act(async () => { fireEvent.click(d.getByRole('button', { name: 'Enable Cloud Storage' })) })
  await settle()
}

describe('a person who accepted the October 26 editions and not the December 31 ones', () => {
  it.each([
    ['stored in this browser', OLD],
    ['only on record', null],
  ])('already signed in, the acceptance %s: the next open signs them out and says the Terms changed', async (_name, stored) => {
    H.record = onRecord(OLD)
    await openSignedIn(stored)
    expect([ctx.current!.status, ctx.current!.user, H.signOut.mock.calls.length, ctx.current!.notice?.kind])
      .toEqual(['signedOut', null, 1, 'terms'])
    expect([localStorage.getItem(STORED), H.writes]).toEqual([null, []])
  })

  it('signing in: asked before the popup opens; accepting records both new editions and keeps the first app', async () => {
    localStorage.setItem(STORED, OLD)
    H.record = onRecord(OLD)
    await chooseGoogle()
    expect([terms() !== null, H.popup.mock.calls.length]).toEqual([true, 0])

    await acceptTerms()
    expect([ctx.current!.status, localStorage.getItem(STORED)]).toEqual(['signedIn', NEW])
    expect(H.writes).toEqual([{
      data: { acceptedAt: 'ts', tosVersion: NEW, privacyPolicyVersion: NEW, authProvider: 'google.com' },
      options: { merge: true },
    }])
    expect(H.record!.appId).toBe('first-app')
  })
})

describe('a person whose record already names the December 31 editions', () => {
  it.each([
    ['this browser still stores the October 26 acceptance', OLD],
    ['this browser stores none', null],
  ])('already signed in, and %s: stays signed in, is not asked, and the record is not written', async (_name, stored) => {
    H.record = onRecord(NEW)
    await openSignedIn(stored)
    expect([ctx.current!.status, ctx.current!.user?.uid, H.signOut.mock.calls.length, ctx.current!.notice])
      .toEqual(['signedIn', 'uid-A', 0, null])
    // The Account window shows the person, and no Terms window is over it.
    expect([screen.queryByText('uid-A@example.com') !== null, terms()]).toEqual([true, null])
    expect([localStorage.getItem(STORED), H.writes, H.record]).toEqual([NEW, [], onRecord(NEW)])
  })

  it('signing in anew in this browser: the record keeps its date and its app', async () => {
    H.record = onRecord(NEW)
    await chooseGoogle()
    await acceptTerms() // before the popup nobody is known, so the window is shown here
    expect([ctx.current!.status, H.writes, H.record]).toEqual(['signedIn', [], onRecord(NEW)])
  })
})

describe('a record that cannot be read', () => {
  it('lets the person in and stores no acceptance, so the next open that can read it asks', async () => {
    H.record = onRecord(OLD)
    H.unreadable = true
    await openSignedIn(OLD)
    expect([ctx.current!.status, localStorage.getItem(STORED), H.writes]).toEqual(['signedIn', OLD, []])

    H.unreadable = false
    await openSignedIn(null) // what this browser stores is left as it was
    expect([ctx.current!.status, ctx.current!.notice?.kind, H.writes, H.record]).toEqual(['signedOut', 'terms', [], onRecord(OLD)])
  })
})

describe('an acceptance given here and not yet on record', () => {
  it.each([
    ['of the October 26 editions', JSON.stringify({ uid: 'uid-A', version: OLD })],
    ['of the December 31 editions, by someone else', JSON.stringify({ uid: 'uid-B', version: NEW })],
    ['that names no person and no edition', '*'],
  ])('%s: does not count, and is not written', async (_name, owed) => {
    H.record = onRecord(OLD)
    localStorage.setItem(OWED, owed)
    await openSignedIn(OLD)
    expect([ctx.current!.status, ctx.current!.notice?.kind, H.writes, H.record]).toEqual(['signedOut', 'terms', [], onRecord(OLD)])
  })

  it('CONTROL — of the December 31 editions, by this person: counts, and is written', async () => {
    H.record = onRecord(OLD)
    localStorage.setItem(OWED, JSON.stringify({ uid: 'uid-A', version: NEW }))
    await openSignedIn(OLD)
    expect([ctx.current!.status, ctx.current!.notice, localStorage.getItem(OWED)]).toEqual(['signedIn', null, null])
    expect(H.record).toEqual({ ...onRecord(NEW), acceptedAt: 'ts' })
  })
})
