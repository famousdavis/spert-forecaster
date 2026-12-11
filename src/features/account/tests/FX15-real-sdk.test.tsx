// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// FX15 with the REAL `firebase/auth` (the harness of FX1-real-sdk.test.tsx): "Continue without signing in" BEFORE auth's
// first report, with a cloud-mode store from before the release awaiting that report. The SDK's persistence (an object
// of its internal shape) is held closed until after the click, so the click comes before the SDK has read it; then it
// opens, holding a SYNTHETIC user or none. Every `fetch` is stubbed to fail as offline, so no service is contacted; the
// case asserts it. Firestore is the rules fake; the Terms read is mocked. Synthetic data only.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'

const R = vi.hoisted(() => {
  const fetches: string[] = []
  globalThis.fetch = (async (input: unknown) => {
    fetches.push(String(input))
    throw new TypeError('offline (test)')
  }) as typeof fetch
  return { auth: null as unknown, app: 0, store: new Map<string, unknown>(), fetches, open: Promise.resolve() as Promise<void> }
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
  readTosAcceptance: async () => 'current',
  writeToSAcceptanceOrThrow: async () => {},
}))

import { initializeApp } from 'firebase/app'
import { initializeAuth, type Auth } from 'firebase/auth'
import { AuthProvider, useAuth, type AuthContextValue } from '@/shared/providers/AuthProvider'
import { useProjectStore } from '@/shared/state/project-store'
import { useSettingsStore } from '@/shared/state/settings-store'
import { TOS_VERSION } from '@/features/auth/lib/tos'
import { resetPersistTargetForTests, setPersistTarget } from '../lib/persistTarget'
import { resetSessionForTests } from '../lib/session-store'
import { endSession } from '../lib/sessionEnd'
import { reset as resetRegistry } from '../lib/writeRegistry'
import { setGoHome } from '../lib/navigation'

const API_KEY = 'test-key'

/** A persistence of the SDK's internal shape whose reads wait until `R.open` resolves. */
class GatedPersistence {
  static type = 'LOCAL'
  type = 'LOCAL'
  async _isAvailable() { return true }
  async _set(k: string, v: unknown) { R.store.set(k, v) }
  async _get(k: string) {
    await R.open
    return R.store.get(k) ?? null
  }
  async _remove(k: string) { R.store.delete(k) }
  _addListener() {}
  _removeListener() {}
}

/** A fresh app and auth instance, its persistence closed; `withUser` puts a synthetic `uid-A` in it. */
function freshAuth(withUser: boolean): () => void {
  const name = `fx15-${++R.app}`
  const t = Date.now()
  R.store.clear()
  let open = () => {}
  R.open = new Promise<void>((r) => { open = r })
  if (withUser) {
    R.store.set(`firebase:authUser:${API_KEY}:${name}`, {
      uid: 'uid-A', email: 'a@example.com', emailVerified: true, displayName: 'Synthetic A', isAnonymous: false,
      providerData: [{ providerId: 'google.com', uid: 'g-1', displayName: 'Synthetic A', email: 'a@example.com', phoneNumber: null, photoURL: null }],
      stsTokenManager: { refreshToken: 'r', accessToken: 'a', expirationTime: t + 3600_000 },
      createdAt: String(t), lastLoginAt: String(t), apiKey: API_KEY, appName: name,
    })
  }
  const app = initializeApp({ apiKey: API_KEY, projectId: 'test-project', authDomain: 'test.invalid' }, name)
  R.auth = initializeAuth(app, { persistence: GatedPersistence as never }) as Auth
  return open
}

const ctx: { current: AuthContextValue | null } = { current: null }
const record = (v: AuthContextValue) => { ctx.current = v }
function Probe() {
  record(useAuth())
  return null
}
const settle = () => act(async () => { for (let i = 0; i < 40; i++) await new Promise((r) => setTimeout(r, 5)) })

const OWN = JSON.stringify({ state: { projects: [{ id: 'own-1', name: 'My own project', unitOfMeasure: 'pts', createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-01T00:00:00.000Z' }], sprints: [], _originRef: 'origin-browser', _changeLog: [], cloudAccountId: '' }, version: 0 })
const legacyRecords = () => Object.keys(localStorage).filter((k) => k.startsWith('spert_acct:legacy:'))
  .map((k) => [k.split(':')[2], (JSON.parse(localStorage.getItem(k)!) as { origin: string; live: boolean })] as const)
  .map(([uid, r]) => [uid, r.origin, r.live])

/** A release-day page: v0.55.1's cloud-mode store (unlabelled), awaiting auth's first report; the hint present. */
async function releaseDay() {
  endSession()
  setPersistTarget('account')
  useProjectStore.setState({ projects: [], sprints: [], _changeLog: [], _originRef: '' } as never)
  localStorage.clear()
  localStorage.setItem('spert_acct:boot', '1')
  localStorage.setItem('spert_acct:legacyDecide', '1')
  localStorage.setItem('spert-storage-mode', 'cloud')
  localStorage.setItem('spert_acct:hint', '1')
  localStorage.setItem('spert_tos_accepted_version', TOS_VERSION)
  localStorage.setItem('spert-data', OWN)
  resetSessionForTests('restoring')
  await act(async () => { await useProjectStore.persist.rehydrate(); await useSettingsStore.persist.rehydrate() })
  render(<AuthProvider><Probe /></AuthProvider>)
  await settle()
}

/** Clicks "Continue without signing in" while the SDK has not read its persistence, then opens it. */
async function continueThenOpen(open: () => void): Promise<void> {
  expect([ctx.current!.status, localStorage.getItem('spert_acct:legacyDecide')]).toEqual(['restoring', '1'])
  const box = { done: Promise.resolve() }
  await act(async () => { box.done = ctx.current!.continueWithoutSigningIn() })
  await settle()
  expect(localStorage.getItem('spert_acct:legacyDecide')).toBe('1') // nothing decided before auth answers
  open()
  await act(async () => { await box.done })
  await settle()
}

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  resetPersistTargetForTests()
  resetRegistry()
  R.fetches.length = 0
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

describe('FX15 with the real firebase/auth: "Continue without signing in" before the first report decides as a reload would', () => {
  it('no persisted user: the store is this browser\'s own, shown in the same page', async () => {
    const open = freshAuth(false)
    await releaseDay()
    await continueThenOpen(open)
    expect([ctx.current!.status, localStorage.getItem('spert_acct:legacyDecide'), legacyRecords()]).toEqual(['signedOut', null, []])
    expect([useProjectStore.getState().projects.map((p) => p.id), localStorage.getItem('spert-data')]).toEqual([['own-1'], OWN])
    expect(R.fetches).toEqual([])
  })

  it('a persisted user uid-A: the store is held for uid-A (live), the page signed out with this browser\'s empty list', async () => {
    const open = freshAuth(true)
    await releaseDay()
    await continueThenOpen(open)
    expect([ctx.current!.status, ctx.current!.user, localStorage.getItem('spert_acct:legacyDecide'), legacyRecords()])
      .toEqual(['signedOut', null, null, [['uid-A', 'boot', true]]])
    expect(useProjectStore.getState().projects).toEqual([])
    expect([R.store.size, [...new Set(R.fetches.map((u) => u.split('?')[0]))]]).toEqual([0, ['https://identitytoolkit.googleapis.com/v1/accounts:lookup']])
  })
})
