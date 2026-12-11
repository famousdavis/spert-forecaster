// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// FX1 with the REAL `firebase/auth` (no mock of the SDK; started from Rev-ACCT-FCPR-C's PROBE-C01): the SDK's own
// `signOut` and listener code drive the real AuthProvider, stores, router and shared steps. Each case builds a fresh
// app and auth instance whose persistence (an object of the SDK's internal shape) holds a SYNTHETIC user, so the SDK
// restores it with no sign-in anywhere. Every `fetch` is stubbed to fail as offline (the SDK's reload then keeps the
// persisted user), so no service is contacted; the case asserts it. Firestore is the rules fake; the Terms read is
// mocked. Asserted: `spert-data` and `spert-settings` byte-for-byte (I4), and the memory already reset when the SDK
// gives the null (§8 step 5).
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'

const R = vi.hoisted(() => {
  const fetches: string[] = []
  globalThis.fetch = (async (input: unknown) => {
    fetches.push(String(input))
    throw new TypeError('offline (test)')
  }) as typeof fetch
  return { auth: null as unknown, app: 0, store: new Map<string, unknown>(), fetches, read: 'current' as 'current' | 'not-current' }
})

vi.mock('@/shared/firebase/config', () => ({
  get auth() { return R.auth },
  db: { fake: true }, app: null, functionsInstance: null, isFirebaseAvailable: true, replaceFirestore: async () => {},
}))
vi.mock('firebase/firestore', async () => (await import('./acctFake')).firestoreMock())
vi.mock('@/shared/firebase/claimPendingInvitations', () => ({ claimPendingInvitationsAndNotify: vi.fn() }))
vi.mock('@/shared/firebase/profileWrites', () => ({ writeUserProfile: vi.fn(async () => {}) }))
vi.mock('@/features/auth/lib/tos', async (orig) => ({
  ...(await orig<object>()),
  readTosAcceptance: async () => R.read,
  writeToSAcceptanceOrThrow: async () => {},
}))

import { initializeApp } from 'firebase/app'
import { initializeAuth, onAuthStateChanged, type Auth } from 'firebase/auth'
import { AuthProvider, useAuth, type AuthContextValue } from '@/shared/providers/AuthProvider'
import { useProjectStore } from '@/shared/state/project-store'
import { useSettingsStore } from '@/shared/state/settings-store'
import { TOS_VERSION } from '@/features/auth/lib/tos'
import { getPersistTarget, resetPersistTargetForTests, setPersistTarget } from '../lib/persistTarget'
import { resetSessionForTests } from '../lib/session-store'
import { endSession } from '../lib/sessionEnd'
import { reset as resetRegistry } from '../lib/writeRegistry'
import { setGoHome } from '../lib/navigation'

const API_KEY = 'test-key'

/** A persistence of the SDK's internal shape: the SDK restores the synthetic user from it. */
class TestPersistence {
  static type = 'LOCAL'
  type = 'LOCAL'
  async _isAvailable() { return true }
  async _set(k: string, v: unknown) { R.store.set(k, v) }
  async _get(k: string) { return R.store.get(k) ?? null }
  async _remove(k: string) { R.store.delete(k) }
  _addListener() {}
  _removeListener() {}
}

/** A fresh app and auth instance with a synthetic persisted user `uid-A`; what the page holds when the SDK says null. */
function freshAuth(): { atNull: { target: string; projects: number; exportName: string } | null } {
  const name = `fx1-${++R.app}`
  const t = Date.now()
  R.store.clear()
  R.store.set(`firebase:authUser:${API_KEY}:${name}`, {
    uid: 'uid-A', email: 'a@example.com', emailVerified: true, displayName: 'Synthetic A', isAnonymous: false,
    providerData: [{ providerId: 'google.com', uid: 'g-1', displayName: 'Synthetic A', email: 'a@example.com', phoneNumber: null, photoURL: null }],
    stsTokenManager: { refreshToken: 'r', accessToken: 'a', expirationTime: t + 3600_000 },
    createdAt: String(t), lastLoginAt: String(t), apiKey: API_KEY, appName: name,
  })
  const app = initializeApp({ apiKey: API_KEY, projectId: 'test-project', authDomain: 'test.invalid' }, name)
  const auth: Auth = initializeAuth(app, { persistence: TestPersistence as never })
  R.auth = auth
  const seen: ReturnType<typeof freshAuth> = { atNull: null }
  // Called in the same notification as the provider's listener, before the provider's chain handles the null.
  onAuthStateChanged(auth, (u) => {
    if (u === null && seen.atNull === null) {
      seen.atNull = { target: getPersistTarget(), projects: useProjectStore.getState().projects.length, exportName: useSettingsStore.getState().exportName }
    }
  })
  return seen
}

const ctx: { current: AuthContextValue | null } = { current: null }
const record = (v: AuthContextValue) => { ctx.current = v }
function Probe() {
  record(useAuth())
  return null
}
const settle = () => act(async () => { for (let i = 0; i < 40; i++) await new Promise((r) => setTimeout(r, 5)) })

const OWN = JSON.stringify({ state: { projects: [{ id: 'own-1', name: 'My own project', unitOfMeasure: 'pts', createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-01T00:00:00.000Z' }], sprints: [], _originRef: 'origin-browser', _changeLog: [{ t: 1, op: 'add', entity: 'project', id: 'own-1' }], cloudAccountId: '' }, version: 0 })
const OWN_SETTINGS = JSON.stringify({ state: { exportName: 'Browser Person', exportId: 'B-1', trialCount: 5000, suppressLocalStorageWarning: true, projectPrefs: {} }, version: 0 })
const records = () => [localStorage.getItem('spert-data'), localStorage.getItem('spert-settings')]

/** A post-adoption browser with its own projects and settings; with the hint, a session lives here (restoring). */
async function page(withHint: boolean, acceptance: string) {
  // A new page's memory: nothing of the last case's projects or settings (written nowhere: the target is 'account',
  // and the browser's records are seeded only after it).
  endSession()
  setPersistTarget('account')
  useProjectStore.setState({ projects: [], sprints: [], _changeLog: [], _originRef: '' } as never)
  useSettingsStore.setState({ exportName: '', exportId: '', trialCount: 10000 } as never)
  localStorage.clear()
  localStorage.setItem('spert_acct:boot', '1')
  if (withHint) localStorage.setItem('spert_acct:hint', '1')
  localStorage.setItem('spert_tos_accepted_version', acceptance)
  localStorage.setItem('spert-data', OWN)
  localStorage.setItem('spert-settings', OWN_SETTINGS)
  resetSessionForTests(withHint ? 'restoring' : 'signedOut')
  setPersistTarget(withHint ? 'account' : 'browser')
  await act(async () => { await useProjectStore.persist.rehydrate(); await useSettingsStore.persist.rehydrate() })
  render(<AuthProvider><Probe /></AuthProvider>)
  await settle()
}

const showsBrowserOwn = () =>
  expect([ctx.current!.status, useProjectStore.getState().projects.map((p) => p.id), useSettingsStore.getState().exportName])
    .toEqual(['signedOut', ['own-1'], 'Browser Person'])

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  resetPersistTargetForTests()
  resetRegistry()
  R.fetches.length = 0
  R.read = 'current'
  setGoHome(vi.fn())
  vi.spyOn(console, 'info').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  setGoHome(null)
})

describe('FX1 with the real firebase/auth: this browser\'s own records survive every sign-out this page runs', () => {
  it('a sign-out by choice after a restore: spert-data and spert-settings byte-for-byte; memory reset before the SDK\'s null', async () => {
    const seen = freshAuth()
    await page(true, TOS_VERSION)
    const before = records()
    expect([ctx.current!.status, ctx.current!.user?.uid]).toEqual(['signedIn', 'uid-A'])
    act(() => { useProjectStore.getState().addProject({ name: 'Account project', unitOfMeasure: 'pts' } as never) })
    await act(async () => { await ctx.current!.signOutByChoice() })
    await settle()
    expect(records()).toEqual(before)
    expect(seen.atNull).toEqual({ target: 'account', projects: 0, exportName: '' })
    showsBrowserOwn()
    // The SDK forgot the user, and its one request (the restore's reload) went to the stub, which refused it.
    expect([R.store.size, [...new Set(R.fetches.map((u) => u.split('?')[0]))]]).toEqual([0, ['https://identitytoolkit.googleapis.com/v1/accounts:lookup']])
  })

  it('the Terms sign-out at a restore (§8.2): the same', async () => {
    const seen = freshAuth()
    R.read = 'not-current'
    await page(true, 'older-version')
    const before = records()
    await settle()
    expect(records()).toEqual(before)
    expect(seen.atNull).toEqual({ target: 'account', projects: 0, exportName: '' })
    showsBrowserOwn()
    expect(ctx.current!.notice?.kind).toBe('terms')
  })

  it('the Terms sign-out at a settle with no hint (the page shows this browser\'s store): the records byte-for-byte and still shown', async () => {
    const seen = freshAuth()
    R.read = 'not-current'
    await page(false, 'older-version')
    await settle()
    expect(records()).toEqual([OWN, OWN_SETTINGS])
    expect(seen.atNull).toEqual({ target: 'browser', projects: 0, exportName: '' })
    showsBrowserOwn()
    expect(ctx.current!.notice?.kind).toBe('terms')
  })
})
