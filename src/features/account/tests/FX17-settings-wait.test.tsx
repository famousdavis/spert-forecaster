// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// FX17 (Rev-ACCT-FCPR-C re-check, "Settings edits while a store is held"): signed out while this browser's settings are
// held (the record awaits its decision, or the store has not read it since), the router keeps only the per-device
// fields, so an edit of an account-held field would be dropped silently. The account-held sections (Simulation, Chart
// Defaults, Export Attribution) show the waiting body instead and take no input; the per-device fields (Notifications;
// Appearance's theme, its own key) stay editable and persist. Once the decision is made and the store read again, the
// fields are editable and an edit persists. Signed in, the account's settings: unchanged (control). The real AppShell,
// stores and router; the AuthProvider's restore state is set here, as in FX6. Synthetic data (the T12 capture) only.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, cleanup, fireEvent, render, renderHook, within } from '@testing-library/react'

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(''),
}))
vi.mock('@/shared/firebase/sync-bus', () => ({ syncBus: { emit: vi.fn(), subscribe: () => () => {} } }))
vi.mock('@/shared/providers/AuthProvider', () => ({
  useAuth: () => ({
    user: null, isFirebaseAvailable: true, signIn: vi.fn(), signingIn: null, notice: null, dismissNotice: vi.fn(),
    restoreTimedOut: false, retryRestore: vi.fn(), continueWithoutSigningIn: vi.fn(async () => {}), announcement: null,
  }),
}))
vi.mock('@/features/auth/hooks/useInvitationLanding', () => ({
  useInvitationLanding: () => ({ state: 'idle', claimedNames: [], claimedElsewhereApps: [], failureMessage: null, dismiss: vi.fn() }),
}))

import { AppShell } from '@/shell/components/AppShell'
import { useProjectStore } from '@/shared/state/project-store'
import { useSettingsStore } from '@/shared/state/settings-store'
import { resetSessionForTests } from '../lib/session-store'
import { resetPersistTargetForTests, setPersistTarget } from '../lib/persistTarget'
import { useAccountHeld, useBrowserSettingsHeld } from '../lib/accountHeld'
import { runBootPhase } from '../lib/boot'
import { decideLegacyStore } from '../lib/decide'
import { showBrowserStore } from '../lib/sessionSteps'

/** T12's captured v0.46.4 cloud-mode store with no `cloudAccountId` (trialCount 20000): it awaits its decision. */
const CAPTURE = 'v0464-cloud-no-cloudaccountid'
function putCapture(): void {
  const c = JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures', `${CAPTURE}.json`), 'utf8')) as { localStorage: Record<string, string> }
  for (const [k, v] of Object.entries(c.localStorage)) localStorage.setItem(k, v)
  runBootPhase()
}
const storedSettings = () => (JSON.parse(localStorage.getItem('spert-settings') ?? '{}') as { state?: Record<string, unknown> }).state ?? {}

const ACCOUNT_HELD = ['Simulation', 'Chart Defaults', 'Export Attribution'] as const
const PER_DEVICE = ['Notifications', 'Appearance'] as const
function section(title: string): HTMLElement {
  const h = [...document.querySelector('main')!.querySelectorAll('h3')].find((e) => e.textContent === title)
  if (!h) throw new Error(`no section ${title}`)
  return h.closest('section')!
}
const waits = (s: HTMLElement) => s.querySelector('[data-testid="cloud-load-message"]') !== null
const controls = (s: HTMLElement) => s.querySelectorAll('input, select, button, textarea').length

/** A page at the stores' current state, on the Settings tab. */
function openSettings(): void {
  render(<AppShell />)
  fireEvent.click(within(document.querySelector('nav')!).getByRole('button', { name: 'Settings' }))
}

/** Signed out with the captured store held for its decision: both stores read it as a page load would. */
async function heldPage(): Promise<void> {
  putCapture()
  resetSessionForTests('signedOut')
  setPersistTarget('browser')
  await act(async () => {
    await useProjectStore.persist.rehydrate()
    await useSettingsStore.persist.rehydrate()
  })
  openSettings()
}

beforeEach(() => {
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })
  localStorage.clear()
  localStorage.setItem('spert_firstRun_seen', 'true')
  resetPersistTargetForTests()
  useAccountHeld.setState({ readFor: null, projectOrder: null })
  useSettingsStore.setState(useSettingsStore.getInitialState())
  useProjectStore.setState({ projects: [], sprints: [], viewingProjectId: null, cloudDataLoaded: false })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); resetSessionForTests('signedOut'); resetPersistTargetForTests() })

describe('FX17: useBrowserSettingsHeld', () => {
  it('is true signed out while the record awaits its decision, and stays true until the store reads it again', async () => {
    putCapture()
    resetSessionForTests('signedOut')
    setPersistTarget('browser')
    await act(async () => { await useSettingsStore.persist.rehydrate() })
    const { result } = renderHook(() => useBrowserSettingsHeld())
    expect(result.current).toBe(true)
    // Decided, not yet read: memory is still the per-device-only read, so it still waits.
    act(() => { expect(decideLegacyStore(null)).toBe('browser') })
    expect(result.current).toBe(true)
    // The read alone re-renders the hook (no session change): the signal.
    await act(async () => { await useSettingsStore.persist.rehydrate() })
    expect(result.current).toBe(false)
  })

  it('reacts to the target and the session: the account\'s target signed out holds; signed in it never waits', async () => {
    resetSessionForTests('signedOut')
    setPersistTarget('browser')
    await act(async () => { await useSettingsStore.persist.rehydrate() })
    const { result } = renderHook(() => useBrowserSettingsHeld())
    expect(result.current).toBe(false)
    act(() => setPersistTarget('account'))
    expect(result.current).toBe(true)
    act(() => resetSessionForTests('signedIn', 'uid-A'))
    expect(result.current).toBe(false)
  })
})

describe('FX17: the Settings tab while this browser\'s settings are held', () => {
  it('the account-held sections show the waiting body and take no input; the setters refuse', async () => {
    await heldPage()
    expect(ACCOUNT_HELD.map((t) => [t, waits(section(t)), controls(section(t))])).toEqual(ACCOUNT_HELD.map((t) => [t, true, 0]))
    const before = localStorage.getItem('spert-settings')
    act(() => { useSettingsStore.getState().setTrialCount(50000); useSettingsStore.getState().setExportName('Someone') })
    expect([useSettingsStore.getState().trialCount, useSettingsStore.getState().exportName, localStorage.getItem('spert-settings')]).toEqual([10000, '', before])
  })

  it('the per-device fields stay editable and persist; the held record\'s other fields are untouched', async () => {
    await heldPage()
    expect(PER_DEVICE.map((t) => [t, waits(section(t)), controls(section(t)) > 0])).toEqual(PER_DEVICE.map((t) => [t, false, true]))
    const before = storedSettings()
    fireEvent.click(within(section('Notifications')).getByRole('checkbox'))
    fireEvent.change(within(section('Appearance')).getByRole('combobox'), { target: { value: 'dark' } })
    expect([storedSettings(), localStorage.getItem('spert-theme')]).toEqual([{ ...before, suppressLocalStorageWarning: true }, 'dark'])
  })

  it('once decided and read again, the fields show the stored values, are editable, and an edit persists', async () => {
    await heldPage()
    act(() => { expect(decideLegacyStore(null)).toBe('browser') })
    expect(waits(section('Simulation'))).toBe(true) // decided, not yet read
    await act(async () => { await showBrowserStore() })
    expect(ACCOUNT_HELD.map((t) => [t, waits(section(t))])).toEqual(ACCOUNT_HELD.map((t) => [t, false]))
    expect(useSettingsStore.getState().trialCount).toBe(20000)
    fireEvent.change(within(section('Simulation')).getByRole('combobox'), { target: { value: '25000' } })
    fireEvent.change(within(section('Export Attribution')).getByLabelText('Name'), { target: { value: 'Pat Example' } })
    expect([storedSettings().trialCount, storedSettings().exportName]).toEqual([25000, 'Pat Example'])
  })

  it('control: signed out with nothing held, every section is editable and an edit persists', async () => {
    resetSessionForTests('signedOut')
    setPersistTarget('browser')
    await act(async () => { await useSettingsStore.persist.rehydrate() })
    openSettings()
    expect([...ACCOUNT_HELD, ...PER_DEVICE].some((t) => waits(section(t)))).toBe(false)
    fireEvent.change(within(section('Simulation')).getByRole('combobox'), { target: { value: '5000' } })
    expect(storedSettings().trialCount).toBe(5000)
  })

  it('control: signed in with the account\'s settings read, unchanged (editable, nothing of them in the browser record)', async () => {
    putCapture() // even with a store awaiting its decision in this browser
    resetSessionForTests('signedIn', 'uid-A')
    useAccountHeld.setState({ readFor: 'uid-A' })
    setPersistTarget('account')
    await act(async () => { await useSettingsStore.persist.rehydrate() })
    openSettings()
    expect(ACCOUNT_HELD.map((t) => [t, waits(section(t)), controls(section(t)) > 0])).toEqual(ACCOUNT_HELD.map((t) => [t, false, true]))
    const before = storedSettings()
    fireEvent.change(within(section('Simulation')).getByRole('combobox'), { target: { value: '5000' } })
    expect([useSettingsStore.getState().trialCount, storedSettings()]).toEqual([5000, before])
  })
})
