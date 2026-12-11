// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// FX6 (Rev-ACCT-FCPR-C -05; I11, §9.4): Settings → Export Projects, the one surface outside the project tabs that lists
// or exports projects, shows the project tabs' waiting body while the list waits (restoring, the account loading or
// unreachable, this browser's store held), and never "No projects to export." for the account. The real AppShell and
// session store; the AuthProvider's restore state is set here. Synthetic data only.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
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
import { resetSessionForTests, type AccountStatus } from '../lib/session-store'
import { projectStorage, resetPersistTargetForTests, setPersistTarget } from '../lib/persistTarget'
import { envelope } from './sessionHarness'

const NONE = 'No projects to export.'

/** The Export Projects section of the Settings tab, in the real AppShell. */
function exportSection(status: AccountStatus, opts: { loaded?: boolean; error?: boolean; projects?: string[] } = {}): HTMLElement {
  resetSessionForTests(status, status === 'signedIn' ? 'uid-A' : null)
  useProjectStore.setState({
    projects: (opts.projects ?? []).map((id) => ({ id, name: `P-${id}`, unitOfMeasure: 'pts', createdAt: 'c', updatedAt: 'u' })) as never,
    cloudDataLoaded: !!opts.loaded, cloudLoadError: opts.error ? { code: 'unavailable' } : null, cloudLoadRetrying: false,
  })
  render(<AppShell />)
  fireEvent.click(within(document.querySelector('nav')!).getByRole('button', { name: 'Settings' }))
  const heading = [...document.querySelector('main')!.querySelectorAll('h3')].find((h) => h.textContent === 'Export Projects')!
  return heading.closest('section')!
}
const waitOf = (section: HTMLElement) =>
  section.querySelector('[data-account-body]')?.getAttribute('data-account-body') ?? (section.querySelector('[data-testid="cloud-load-message"]') ? 'loading' : null)

beforeEach(() => {
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })
  localStorage.clear()
  localStorage.setItem('spert_firstRun_seen', 'true')
  H.restoreTimedOut = false
  resetPersistTargetForTests()
  useProjectStore.setState({ projects: [], sprints: [], viewingProjectId: null, cloudDataLoaded: false })
})
afterEach(() => { cleanup(); resetSessionForTests('signedOut'); resetPersistTargetForTests() })

describe('FX6: Export Projects while the project list waits', () => {
  it.each([
    ['restoring', {}, false, 'loading'],
    ['restoring, past the 8 s bound', {}, true, 'timeout'],
    ['signed in, the first load outstanding', { loaded: false }, false, 'loading'],
    ['signed in, the account unreachable', { error: true }, false, 'unreachable'],
  ] as const)('%s: the waiting body, never "No projects to export."', (label, opts, timedOut, wait) => {
    H.restoreTimedOut = timedOut
    const section = exportSection(label.startsWith('restoring') ? 'restoring' : 'signedIn', opts)
    expect([waitOf(section), section.textContent?.includes(NONE)]).toEqual([wait, false])
    expect(within(section).queryByRole('button', { name: /^Export/ })).toBeNull()
  })

  it('signed out with this browser\'s store held for auth\'s report (FX5): the waiting body', async () => {
    localStorage.setItem('spert_acct:legacyDecide', '1')
    localStorage.setItem('spert-data', envelope(['own']))
    setPersistTarget('browser')
    await act(async () => { await useProjectStore.persist.rehydrate() })
    const section = exportSection('signedOut')
    expect([waitOf(section), section.textContent?.includes(NONE)]).toEqual(['loading', false])
    expect(await projectStorage.getItem('spert-data')).toMatchObject({ state: { projects: [] } })
  })

  it('controls: settled signed out with no projects says so; signed in and loaded lists them', () => {
    let section = exportSection('signedOut')
    expect([waitOf(section), section.textContent?.includes(NONE)]).toEqual([null, true])
    cleanup()
    section = exportSection('signedIn', { loaded: true, projects: ['a1'] })
    expect([waitOf(section), within(section).getByRole('checkbox', { name: 'Select P-a1 for export' }) !== null]).toEqual([null, true])
  })
})
