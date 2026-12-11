// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// FX17 through the real AuthProvider (FX5's harness, T12's captured state): the Settings tab's account-held sections
// wait while this browser's settings are held for auth's report, and once the report decides the store and the page
// reads it again, they are editable and an edit persists. Two decisions: no user (the browser's own: its stored values
// come back) and "Continue without signing in" before the report, then the ended session (held for that account: the
// browser's settings start from the per-device fields). Firebase Auth and Firestore faked. Synthetic data only.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react'

const H = vi.hoisted(() => ({ listener: null as null | ((u: unknown) => unknown), signOut: vi.fn() }))
vi.mock('firebase/auth', () => ({
  onAuthStateChanged: (_a: unknown, cb: (u: unknown) => unknown) => {
    H.listener = cb
    return () => { H.listener = null }
  },
  signOut: () => H.signOut(),
}))
vi.mock('firebase/firestore', async () => (await import('./acctFake')).firestoreMock())
vi.mock('@/shared/firebase/config', async () => ({ ...(await import('./acctFake')).configMock(), auth: {} }))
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

import { AppShell } from '@/shell/components/AppShell'
import { useSettingsStore } from '@/shared/state/settings-store'
import { runBootPhase } from '../lib/boot'
import { resetPersistTargetForTests } from '../lib/persistTarget'
import { reset as resetRegistry } from '../lib/writeRegistry'
import { fake, fakeSignOut } from './acctFake'
import { ctx, makePage, user } from './sessionHarness'

const page = makePage(() => H.listener)
const A = user('uid-A')

function putCapture(): void {
  const c = JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures', 'v0464-cloud-no-cloudaccountid.json'), 'utf8')) as { localStorage: Record<string, string> }
  for (const [k, v] of Object.entries(c.localStorage)) localStorage.setItem(k, v)
  runBootPhase()
}
const storedSettings = () => (JSON.parse(localStorage.getItem('spert-settings') ?? '{}') as { state?: Record<string, unknown> }).state ?? {}
function section(title: string): HTMLElement {
  const h = [...document.querySelector('main')!.querySelectorAll('h3')].find((e) => e.textContent === title)!
  return h.closest('section')!
}
const simulationWaits = () => within(section('Simulation')).queryByTestId('cloud-load-message') !== null
const openSettings = () => fireEvent.click(within(document.querySelector('nav')!).getByRole('button', { name: 'Settings' }))
const chooseTrials = (v: string) => fireEvent.change(within(section('Simulation')).getByRole('combobox'), { target: { value: v } })

beforeEach(() => {
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })
  localStorage.clear()
  sessionStorage.clear()
  fake.reset()
  resetPersistTargetForTests()
  resetRegistry()
  useSettingsStore.setState(useSettingsStore.getInitialState())
  H.signOut.mockReset().mockImplementation(fakeSignOut(() => H.listener))
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'info').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('FX17: the account-held Settings wait for the decision, then take edits', () => {
  it('signed out before auth\'s first report: waits; a no-user report decides it the browser\'s own, read again, editable', async () => {
    putCapture()
    await page.load(false, <AppShell />)
    openSettings()
    expect([ctx.current!.status, localStorage.getItem('spert_acct:legacyDecide'), simulationWaits()]).toEqual(['signedOut', '1', true])

    await page.report(null)
    expect([localStorage.getItem('spert_acct:legacyDecide'), simulationWaits(), useSettingsStore.getState().trialCount]).toEqual([null, false, 20000])
    chooseTrials('25000')
    expect(storedSettings().trialCount).toBe(25000)
  })

  it('"Continue without signing in" before the report: waits; the ended session\'s report holds it for A; editable after', async () => {
    putCapture()
    await page.load(true, <AppShell />)
    await act(async () => { await ctx.current!.continueWithoutSigningIn() })
    openSettings()
    expect([ctx.current!.status, simulationWaits(), screen.queryByLabelText('Name')]).toEqual(['signedOut', true, null])

    await page.report(A)
    expect([ctx.current!.status, localStorage.getItem('spert_acct:legacyDecide'), simulationWaits()]).toEqual(['signedOut', null, false])
    expect(Object.keys(localStorage).filter((k) => k.startsWith('spert_acct:legacy:uid-A:'))).toHaveLength(1)
    chooseTrials('5000')
    expect(storedSettings().trialCount).toBe(5000)
  })
})
