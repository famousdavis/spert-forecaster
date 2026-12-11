// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// FX20 (Orch-ACCT-3, "one announcement on Settings"): while Settings waits, its account-held sections (FX17) and Export
// Projects (FX6) each show the waiting body, so the page can show the waiting line up to four times. Exactly ONE of them
// carries a live region (`role="status"`, `role="alert"` or `aria-live`); the others show the same words with none.
// The project tabs' own waiting body keeps its one region (control). The real AppShell, stores and router; the
// AuthProvider's restore state is set here, as in FX6 and FX17. Synthetic data (the T12 capture) only.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, cleanup, fireEvent, render, within } from '@testing-library/react'

const H = vi.hoisted(() => ({ restoreTimedOut: false }))
vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(''),
}))
vi.mock('@/shared/firebase/sync-bus', () => ({ syncBus: { emit: vi.fn(), subscribe: () => () => {} } }))
vi.mock('@/shared/providers/AuthProvider', () => ({
  useAuth: () => ({
    user: null, isFirebaseAvailable: true, signIn: vi.fn(), signingIn: null, notice: null, dismissNotice: vi.fn(),
    restoreTimedOut: H.restoreTimedOut, retryRestore: vi.fn(), continueWithoutSigningIn: vi.fn(async () => {}), announcement: null,
  }),
}))
vi.mock('@/features/auth/hooks/useInvitationLanding', () => ({
  useInvitationLanding: () => ({ state: 'idle', claimedNames: [], claimedElsewhereApps: [], failureMessage: null, dismiss: vi.fn() }),
}))

import { AppShell } from '@/shell/components/AppShell'
import { useProjectStore } from '@/shared/state/project-store'
import { useSettingsStore } from '@/shared/state/settings-store'
import { resetSessionForTests, type AccountStatus } from '../lib/session-store'
import { resetPersistTargetForTests, setPersistTarget } from '../lib/persistTarget'
import { useAccountHeld } from '../lib/accountHeld'
import { runBootPhase } from '../lib/boot'
import { decideLegacyStore } from '../lib/decide'
import { CloudLoadingPanel } from '@/shell/components/CloudLoadingPanel'
import { QuietWait } from '../components/AccountBody'

/** T12's captured v0.46.4 cloud-mode store with no `cloudAccountId`: it awaits its decision. */
function putCapture(): void {
  const c = JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures', 'v0464-cloud-no-cloudaccountid.json'), 'utf8')) as { localStorage: Record<string, string> }
  for (const [k, v] of Object.entries(c.localStorage)) localStorage.setItem(k, v)
  runBootPhase()
}

async function readStores(): Promise<void> {
  await act(async () => {
    await useProjectStore.persist.rehydrate()
    await useSettingsStore.persist.rehydrate()
  })
}

function open(tab: 'Settings' | 'Projects'): void {
  render(<AppShell />)
  fireEvent.click(within(document.querySelector('nav')!).getByRole('button', { name: tab }))
}

/** The waiting bodies on the page, and the line each shows (its first paragraph). */
const shown = () => [...document.querySelectorAll('[data-testid="cloud-load-message"], [data-account-body]')]
const lineOf = (body: Element) => (body.matches('p') ? body : body.querySelector('p'))!.textContent!

/** Every live region on the page whose text holds `line`. */
function liveHolding(line: string): Element[] {
  return [...document.querySelectorAll('[role="status"], [role="alert"], [aria-live]')]
    .filter((e) => e.getAttribute('aria-live') !== 'off' && (e.textContent ?? '').includes(line))
}

/** [the waiting line, how many times the page shows it, how many live regions hold it]. */
function census(): [string, number, number] {
  const bodies = shown()
  expect(bodies.length).toBeGreaterThan(0)
  const line = lineOf(bodies[0]!)
  expect(bodies.every((b) => lineOf(b) === line)).toBe(true)
  return [line, bodies.length, liveHolding(line).length]
}

function account(status: AccountStatus, opts: { loaded?: boolean; error?: boolean } = {}): void {
  resetSessionForTests(status, status === 'signedIn' ? 'uid-A' : null)
  useProjectStore.setState({ cloudDataLoaded: !!opts.loaded, cloudLoadError: opts.error ? { code: 'unavailable' } : null, cloudLoadRetrying: false })
}

const LOADING = 'Loading your projects from the cloud…'

beforeEach(() => {
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })
  localStorage.clear()
  localStorage.setItem('spert_firstRun_seen', 'true')
  H.restoreTimedOut = false
  resetPersistTargetForTests()
  useAccountHeld.setState({ readFor: null, projectOrder: null })
  useSettingsStore.setState(useSettingsStore.getInitialState())
  useProjectStore.setState({ projects: [], sprints: [], viewingProjectId: null, cloudDataLoaded: false })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); resetSessionForTests('signedOut'); resetPersistTargetForTests() })

describe('FX20: Settings announces its waiting line once, in every waiting state', () => {
  it('signed out, the store awaiting its decision: four sections show the line, one announces it', async () => {
    putCapture()
    resetSessionForTests('signedOut')
    setPersistTarget('browser')
    await readStores()
    open('Settings')
    expect(census()).toEqual([LOADING, 4, 1])
  })

  it('signed out, decided but not yet read again: the settings sections and Export Projects, one announcement', async () => {
    putCapture()
    resetSessionForTests('signedOut')
    setPersistTarget('browser')
    await readStores()
    act(() => { expect(decideLegacyStore(null)).toBe('browser') })
    open('Settings')
    const [line, times, live] = census()
    expect([line, times >= 3, live]).toEqual([LOADING, true, 1])
  })

  it('signed out on the account\'s target (settings held, the project list not waiting): three sections, one announcement', async () => {
    resetSessionForTests('signedOut')
    setPersistTarget('browser')
    await readStores()
    act(() => setPersistTarget('account'))
    open('Settings')
    expect(census()).toEqual([LOADING, 3, 1])
  })

  it.each([
    ['restoring', 'restoring', {}, false],
    ['restoring, past the 8 s bound', 'restoring', {}, true],
    ['signed in, the first load outstanding', 'signedIn', { loaded: false }, false],
    ['signed in, the account unreachable', 'signedIn', { error: true }, false],
  ] as const)('%s: Export Projects alone waits, and announces', (_label, status, opts, timedOut) => {
    H.restoreTimedOut = timedOut
    account(status, opts)
    open('Settings')
    const [, times, live] = census()
    expect([times, live]).toEqual([1, 1])
  })
})

describe('FX20 control: the project tabs\' own waiting body keeps its one live region', () => {
  it.each([
    ['signed in, the first load outstanding', 'signedIn', { loaded: false }, false, 'status'],
    ['restoring, past the 8 s bound', 'restoring', {}, true, 'alert'],
    ['signed in, the account unreachable', 'signedIn', { error: true }, false, 'alert'],
  ] as const)('%s', (_label, status, opts, timedOut, role) => {
    H.restoreTimedOut = timedOut
    account(status, opts)
    open('Projects')
    const [line, times, live] = census()
    expect([times, live, liveHolding(line)[0]!.getAttribute('role')]).toEqual([1, 1, role])
  })
})

describe('FX20: QuietWait shows each waiting body\'s words with no live region', () => {
  it.each(['loading', 'timeout', 'unreachable'] as const)('%s', (wait) => {
    const h = { onRetryLoad: vi.fn(), onRetryRestore: vi.fn(), onContinue: vi.fn() }
    const { container } = render(<><div data-k="live"><CloudLoadingPanel wait={wait} {...h} /></div><div data-k="quiet"><QuietWait><CloudLoadingPanel wait={wait} {...h} /></QuietWait></div></>)
    const [live, quiet] = ['live', 'quiet'].map((k) => container.querySelector(`[data-k="${k}"]`)!)
    const regions = (e: Element) => e.querySelectorAll('[role], [aria-live]').length
    expect([quiet.innerHTML === live.innerHTML, live.textContent === quiet.textContent, regions(live), regions(quiet)]).toEqual([false, true, 1, 0])
  })
})
