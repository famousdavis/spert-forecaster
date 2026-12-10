// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// The account's notices and bodies in the real AppShell (ACCT26 step 3; ACCOUNT-CONTRACT §11.1, §8.2, §8.3, §9.1,
// §9.2, §9.4, §10): the FRAME notices slot in §11.1's order, the caution only once settled signed out, the moved line
// signed out, the candidates line signed in on the collection screen only, and the waiting body. The session status is
// the real session store's; the AuthProvider's notice and restore state are set here. Synthetic data only.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act, cleanup, fireEvent, render, within } from '@testing-library/react'

const H = vi.hoisted(() => ({
  notice: null as null | { kind: 'terms' | 'elsewhere'; held: boolean; lost: boolean },
  restoreTimedOut: false,
  retryRestore: vi.fn(),
  continueWithoutSigningIn: vi.fn(async () => {}),
  dismissNotice: vi.fn(),
  invite: 'idle' as 'idle' | 'pre_auth',
}))
vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(''),
}))
vi.mock('@/shared/firebase/sync-bus', () => ({ syncBus: { emit: vi.fn(), subscribe: () => () => {} } }))
vi.mock('@/shared/providers/AuthProvider', () => ({
  useAuth: () => ({
    user: null, isFirebaseAvailable: true, signIn: vi.fn(), signingIn: null, notice: H.notice, dismissNotice: H.dismissNotice,
    restoreTimedOut: H.restoreTimedOut, retryRestore: H.retryRestore, continueWithoutSigningIn: H.continueWithoutSigningIn,
    announcement: null,
  }),
}))
vi.mock('@/features/auth/hooks/useInvitationLanding', () => ({
  useInvitationLanding: () => ({ state: H.invite, claimedNames: [], claimedElsewhereApps: [], failureMessage: null, dismiss: vi.fn() }),
}))

import { AppShell } from '@/shell/components/AppShell'
import { useProjectStore } from '@/shared/state/project-store'
import { resetSessionForTests, type AccountStatus } from '../lib/session-store'
import { setCandidates } from '../lib/candidates'

const notices = () => [...document.querySelector('[data-sf="notices"]')!.children] as HTMLElement[]
/** Each notice by what it is. */
const kind = (n: HTMLElement): string => {
  const t = n.textContent ?? ''
  if (n.dataset.accountNotice) return n.dataset.accountNotice
  if (t.startsWith("✕You've been invited")) return 'invitation'
  if (t.includes('free to use')) return 'first-run'
  if (t.includes('exists only in this browser')) return 'caution'
  return `? ${t.slice(0, 30)}`
}
const main = () => document.querySelector('main')!

function page(status: AccountStatus, opts: { loaded?: boolean; error?: boolean } = {}) {
  resetSessionForTests(status, status === 'signedIn' ? 'uid-A' : null)
  useProjectStore.setState({ cloudDataLoaded: !!opts.loaded, cloudLoadError: opts.error ? { code: 'unavailable' } : null, cloudLoadRetrying: false })
  return render(<AppShell />)
}

beforeEach(() => {
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })
  localStorage.clear()
  sessionStorage.clear()
  H.notice = null
  H.restoreTimedOut = false
  H.invite = 'idle'
  H.retryRestore.mockClear()
  H.continueWithoutSigningIn.mockClear()
  setCandidates(null)
  useProjectStore.setState({ projects: [], sprints: [], viewingProjectId: null, cloudDataLoaded: false })
})
afterEach(() => { cleanup(); resetSessionForTests('signedOut') })

describe('§11.1: the notices, in order, in the frame\'s notices slot', () => {
  it('settled signed out: invitation, first-run, the sign-out notice, the caution, the moved line', () => {
    H.invite = 'pre_auth'
    H.notice = { kind: 'elsewhere', held: true, lost: true }
    localStorage.setItem('spert_acct:movedLine', JSON.stringify({ n: 3, at: '2026-12-01T12:00:00.000Z' }))
    page('signedOut')
    expect(notices().map(kind)).toEqual(['invitation', 'first-run', 'elsewhere', 'caution', 'moved'])
  })

  it('signed in, on the collection screen: the candidates line, and none of the signed-out notices', () => {
    H.notice = { kind: 'terms', held: false, lost: false }
    localStorage.setItem('spert_acct:movedLine', JSON.stringify({ n: 3, at: 1764590400000 }))
    localStorage.setItem('spert_firstRun_seen', 'true')
    act(() => setCandidates({ counted: 2, listed: 2, review: vi.fn(), dismiss: vi.fn() }))
    page('signedIn', { loaded: true })
    expect(notices().map(kind)).toEqual(['candidates'])
    expect(notices()[0].textContent).toBe("This browser has 2 projects that aren't in your account. Review…Don't show again for these")
  })

  it('the candidates line is on the collection screen only, and never while the account is unreachable', () => {
    localStorage.setItem('spert_firstRun_seen', 'true')
    act(() => setCandidates({ counted: 1, listed: 1, review: vi.fn(), dismiss: vi.fn() }))
    page('signedIn', { loaded: true })
    expect(notices().map(kind)).toEqual(['candidates'])
    fireEvent.click(within(document.querySelector('nav')!).getByRole('button', { name: 'Settings' }))
    expect(notices().map(kind)).toEqual([])
    cleanup()
    page('signedIn', { error: true })
    expect(notices().map(kind)).toEqual([])
  })
})

describe('§9.2: the caution only once settled signed out', () => {
  it('restoring: no caution, no moved line, no sign-out notice, no signed-out invitation', () => {
    H.invite = 'pre_auth'
    H.notice = { kind: 'elsewhere', held: false, lost: false }
    localStorage.setItem('spert_acct:movedLine', JSON.stringify({ n: 1, at: 1764590400000 }))
    page('restoring')
    expect(notices().map(kind)).toEqual(['first-run'])
  })

  it('control: settled signed out, the caution shows', () => {
    page('signedOut')
    expect(notices().map(kind)).toContain('caution')
  })
})

describe('the sign-out notices\' words (§8.2, §8.3) and the moved line (§7.4)', () => {
  it.each([
    [{ kind: 'terms', held: false, lost: false }, 'You were signed out because the Terms of Service or Privacy Policy changed. Sign in again to review them. Your projects in your account are safe.Got it'],
    [{ kind: 'elsewhere', held: false, lost: false }, 'You were signed out. Sign in again to see the projects in your account.Got it'],
    [{ kind: 'elsewhere', held: true, lost: false }, "You were signed out. Sign in again to see the projects in your account. Changes made in this tab that hadn't reached your account are kept in this browser for you.Got it"],
    [{ kind: 'terms', held: false, lost: true }, "You were signed out because the Terms of Service or Privacy Policy changed. Sign in again to review them. Your projects in your account are safe. Some changes in this tab weren't saved.Got it"],
  ] as const)('%o', (n, text) => {
    H.notice = { ...n }
    localStorage.setItem('spert_firstRun_seen', 'true')
    page('signedOut')
    const el = notices().find((x) => x.dataset.accountNotice === n.kind)!
    expect([el.className, el.textContent]).toEqual(['sf-notice sf-notice--caution', text])
    fireEvent.click(within(el).getByRole('button', { name: 'Got it' }))
    expect(H.dismissNotice).toHaveBeenCalled()
  })

  it('the moved line: the module\'s words with the date the caller formats; "Got it" removes the record', () => {
    localStorage.setItem('spert_firstRun_seen', 'true')
    localStorage.setItem('spert_acct:movedLine', JSON.stringify({ n: 1, at: 1764590400000 }))
    page('signedOut')
    const el = notices().find((x) => x.dataset.accountNotice === 'moved')!
    expect(el.querySelector('p')!.textContent).toBe(`1 project was moved from this browser into an account on ${new Date(1764590400000).toLocaleDateString()}.`)
    fireEvent.click(within(el).getByRole('button', { name: 'Got it' }))
    expect([localStorage.getItem('spert_acct:movedLine'), notices().map(kind)]).toEqual([null, ['caution']])
  })
})

describe('the waiting body (§9.1, §9.4): the frame stays, the body waits', () => {
  it('restoring: the loading line under the Projects heading row; past 8 s, the timeout with its two buttons', () => {
    page('restoring')
    expect(main().querySelector('h1')!.textContent).toBe('Projects')
    expect(within(main()).getByRole('status').textContent).toBe('Loading your projects from the cloud…')
    cleanup()
    H.restoreTimedOut = true
    page('restoring')
    const body = main().querySelector('[data-account-body="timeout"]') as HTMLElement
    fireEvent.click(within(body).getByRole('button', { name: 'Try again' }))
    fireEvent.click(within(body).getByRole('button', { name: 'Continue without signing in' }))
    expect([H.retryRestore.mock.calls.length, H.continueWithoutSigningIn.mock.calls.length]).toEqual([1, 1])
  })

  it('signed in, the first load failing: §9.4\'s body, never an empty list; Try again wakes the retry', () => {
    page('signedIn', { error: true })
    const before = useProjectStore.getState().cloudLoadRetryRequests
    const body = main().querySelector('[data-account-body="unreachable"]') as HTMLElement
    expect(body.querySelector('p')!.textContent).toBe("Couldn't reach your account. SPERT® Forecaster will keep trying.")
    expect(main().querySelector('[data-sf="empty"]')).toBeNull()
    fireEvent.click(within(body).getByRole('button', { name: 'Try again' }))
    expect(useProjectStore.getState().cloudLoadRetryRequests).toBe(before + 1)
  })
})
