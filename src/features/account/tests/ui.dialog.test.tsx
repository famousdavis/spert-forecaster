// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// The chip and the Account dialog through the REAL AuthProvider (ACCT26 step 3; ACCOUNT-CONTRACT §4, §5, §6.1, §8.1;
// T7, T14's question). Firebase Auth, the Firestore instance, the Terms record and the popup are fakes; the session
// store, the stores, the registry, the shared steps and every word are real. Synthetic data only.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { useRef, useState } from 'react'
import type { User } from 'firebase/auth'

const H = vi.hoisted(() => ({
  listener: null as null | ((u: unknown) => unknown),
  signOut: vi.fn(),
  popup: vi.fn(),
  write: vi.fn(async () => {}),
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
  readTosAcceptance: async () => 'current',
  writeToSAcceptanceOrThrow: () => H.write(),
}))

import { AuthProvider } from '@/shared/providers/AuthProvider'
import { useProjectStore } from '@/shared/state/project-store'
import { TOS_VERSION } from '@/features/auth/lib/tos'
import { resetPersistTargetForTests, setPersistTarget } from '../lib/persistTarget'
import { resetSessionForTests } from '../lib/session-store'
import { reset as resetRegistry, trackWrite } from '../lib/writeRegistry'
import { setGoHome } from '../lib/navigation'
import { setCandidates } from '../lib/candidates'
import { AccountChip } from '../components/AccountChip'
import { AccountDialog } from '../components/AccountDialog'
import { AccountAnnouncer } from '../components/AccountAnnouncer'
import { fakeSignOut } from './acctFake'

const A = { uid: 'uid-A', providerData: [{ providerId: 'google.com' }], displayName: 'Lovelace, Ada', email: 'ada@example.com' } as unknown as User
const ACCEPT = 'spert_tos_accepted_version'

function Page() {
  const [open, setOpen] = useState(false)
  const chipRef = useRef<HTMLButtonElement>(null)
  return (
    <>
      <AccountChip onOpen={() => setOpen(true)} buttonRef={chipRef} />
      <AccountDialog open={open} onClose={() => setOpen(false)} returnFocusTo={() => chipRef.current} />
      <AccountAnnouncer />
    </>
  )
}

const settle = () => act(async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0)) })
const report = async (u: User | null) => {
  await act(async () => { await H.listener!(u) })
  await settle()
}
const chip = () => document.querySelector<HTMLButtonElement>('[data-sf="chip"]')!
const dialog = () => document.querySelector<HTMLElement>('[data-sf="account"]')
const terms = () => screen.queryByRole('dialog', { name: 'Enable Cloud Storage' })
const title = () => document.getElementById(dialog()!.getAttribute('aria-labelledby')!)!
const open = async () => { await act(async () => { fireEvent.click(chip()) }); await settle() }
const button = (name: string, scope: HTMLElement = dialog()!) => within(scope).getByRole('button', { name })
const press = async (key: string) => { await act(async () => { fireEvent.keyDown(document.activeElement ?? document.body, { key }) }); await settle() }

async function signedOutPage() {
  setPersistTarget('browser')
  resetSessionForTests('signedOut')
  render(<AuthProvider><Page /></AuthProvider>)
  await settle()
}
async function restoringPage() {
  localStorage.setItem('spert_acct:hint', '1')
  setPersistTarget('account')
  resetSessionForTests('restoring')
  render(<AuthProvider><Page /></AuthProvider>)
  await settle()
}
async function signedInPage() {
  localStorage.setItem(ACCEPT, TOS_VERSION)
  await restoringPage()
  await report(A)
}

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_FIREBASE_API_KEY', 'k')
  vi.stubEnv('NEXT_PUBLIC_FIREBASE_PROJECT_ID', 'p')
  localStorage.clear()
  sessionStorage.clear()
  resetPersistTargetForTests()
  resetRegistry()
  setCandidates(null)
  useProjectStore.setState({ projects: [], sprints: [], projectRoles: {}, cloudDataLoaded: false, _originRef: 'o-1' } as never)
  H.signOut.mockReset().mockImplementation(fakeSignOut(() => H.listener))
  H.popup.mockReset()
  H.write.mockReset().mockResolvedValue(undefined)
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

describe('T7: the chip (§4)', () => {
  it('restoring: "Account", named "Account, checking sign-in", aria-disabled, no popup, never hidden; a click opens nothing', async () => {
    await restoringPage()
    const c = chip()
    expect([c.textContent, c.getAttribute('aria-label'), c.getAttribute('aria-disabled'), c.getAttribute('aria-haspopup'), c.querySelector('.sf-chip-act')])
      .toEqual(['Account', 'Account, checking sign-in', 'true', null, null])
    expect([c.hidden, c.getAttribute('data-sf-account')]).toEqual([false, '1'])
    await open()
    expect(dialog()).toBeNull()
    // ...and nothing opens later, when the restore settles (the click was never taken).
    await report(null)
    expect([dialog(), chip().getAttribute('aria-label')]).toEqual([null, 'Sign in'])
  })

  it('signed out and signed in: names from the module, aria-haspopup="dialog", the same one button throughout', async () => {
    await restoringPage()
    const node = chip()
    await report(null)
    expect([chip().getAttribute('aria-label'), chip().getAttribute('aria-haspopup'), chip().getAttribute('aria-disabled'), chip().textContent])
      .toEqual(['Sign in', 'dialog', null, 'Local onlySign in'])
    localStorage.setItem(ACCEPT, TOS_VERSION)
    H.popup.mockImplementation(async () => { await H.listener!(A); return A })
    await open()
    await act(async () => { fireEvent.click(button('Sign in with Google')) })
    await settle()
    // "Lovelace, Ada" (Microsoft's order) reads Ada.
    expect([chip().getAttribute('aria-label'), chip().getAttribute('aria-haspopup'), chip() === node]).toEqual(['Signed in as Ada. Open account.', 'dialog', true])
  })
})

describe('the Account dialog, signed out (§5)', () => {
  it('a modal dialog labelled by its title "Sign in", the module\'s text, Google then Microsoft, the note, no radios', async () => {
    await signedOutPage()
    await open()
    const d = dialog()!
    expect([d.getAttribute('role'), d.getAttribute('aria-modal'), title().textContent, d.contains(title()), title().getAttribute('tabindex')])
      .toEqual(['dialog', 'true', 'Sign in', true, '-1'])
    expect(d.querySelectorAll('input[type="radio"], [role="radio"]').length).toBe(0)
    const names = within(d).getAllByRole('button').map((b) => b.textContent)
    expect(names).toEqual(['×', 'Sign in with Google', 'Sign in with Microsoft'])
    expect(d.textContent).toContain('Microsoft sign-in requires a work or school account. For a personal account, use Google.')
    const p = [...d.querySelectorAll('p')].find((x) => x.textContent?.startsWith('When you sign in'))!
    expect(p.textContent).toBe('When you sign in, SPERT® Forecaster shows the projects in your account. You can then open them on any device and share them with other people. The projects saved in this browser stay here, and you can move them into your account after you sign in.')
    expect(p.querySelector('span')?.className).toBe('sf-mark sf-mark--inline')
  })

  it('focus is on the title at EVERY opening; Escape, × and the backdrop close it and focus goes back to the chip', async () => {
    await signedOutPage()
    for (const close of [
      () => press('Escape'),
      async () => { await act(async () => { fireEvent.click(button('Close')) }); await settle() },
      async () => { await act(async () => { fireEvent.click(document.querySelector('[data-modal-surface] > [aria-hidden="true"]')!) }); await settle() },
    ]) {
      await open()
      expect(document.activeElement).toBe(title())
      await close()
      expect([dialog(), document.activeElement]).toEqual([null, chip()])
    }
  })

  it('with no Firebase in the build: Signed out at once, both buttons disabled, the no-Firebase line', async () => {
    vi.unstubAllEnvs()
    vi.stubEnv('NEXT_PUBLIC_FIREBASE_API_KEY', '')
    await signedOutPage()
    expect(chip().getAttribute('aria-label')).toBe('Sign in')
    await open()
    expect([button('Sign in with Google').hasAttribute('disabled'), button('Sign in with Microsoft').hasAttribute('disabled')]).toEqual([true, true])
    expect(dialog()!.textContent).toContain("Sign-in isn't available in this build.")
  })

  it('while the popup is open both buttons are disabled and the pressed one reads "Signing in…"', async () => {
    localStorage.setItem(ACCEPT, TOS_VERSION)
    await signedOutPage()
    H.popup.mockImplementation(() => new Promise(() => {}))
    await open()
    await act(async () => { fireEvent.click(button('Sign in with Microsoft')) })
    const bs = within(dialog()!).getAllByRole('button').slice(1)
    expect(bs.map((b) => [b.textContent, b.hasAttribute('disabled')])).toEqual([['Sign in with Google', true], ['Signing in…', true]])
  })

  it('an error shows the module\'s words with role="alert", and the next attempt clears it', async () => {
    localStorage.setItem(ACCEPT, TOS_VERSION)
    await signedOutPage()
    H.popup.mockRejectedValueOnce(Object.assign(new Error('x'), { code: 'auth/popup-blocked' }))
    await open()
    await act(async () => { fireEvent.click(button('Sign in with Google')) })
    await settle()
    expect(within(dialog()!).getByRole('alert').textContent).toBe('Your browser blocked the sign-in window. Allow pop-ups for this site and try again.')
    // D22 removed the acceptance, so the next attempt opens the Terms: the error is gone at once.
    await act(async () => { fireEvent.click(button('Sign in with Google')) })
    expect([within(dialog()!).queryByRole('alert'), !!terms()]).toEqual([null, true])
  })
})

describe('the Terms gate in the dialog (§6.1, D22)', () => {
  it('no acceptance: the Terms open first; Escape closes only them, no popup; accepting stores it, then opens the popup', async () => {
    await signedOutPage()
    H.popup.mockImplementation(() => new Promise(() => {}))
    await open()
    await act(async () => { fireEvent.click(button('Sign in with Google')) })
    expect([!!terms(), H.popup.mock.calls.length]).toEqual([true, 0])
    await press('Escape')
    expect([terms(), !!dialog(), H.popup.mock.calls.length, localStorage.getItem(ACCEPT)]).toEqual([null, true, 0, null])
    await act(async () => { fireEvent.click(button('Sign in with Google')) })
    const t = terms()!
    expect(button('Enable Cloud Storage', t).hasAttribute('disabled')).toBe(true)
    await act(async () => { fireEvent.click(within(t).getByRole('checkbox')) })
    await act(async () => { fireEvent.click(button('Enable Cloud Storage', t)) })
    expect([terms(), H.popup.mock.calls, localStorage.getItem(ACCEPT)]).toEqual([null, [['google']], TOS_VERSION])
  })

  it('D22: a popup that closes after the Terms were accepted forgets them, and the next sign-in shows the Terms again', async () => {
    await signedOutPage()
    H.popup.mockRejectedValue(Object.assign(new Error('closed'), { code: 'auth/popup-closed-by-user' }))
    await open()
    await act(async () => { fireEvent.click(button('Sign in with Google')) })
    await act(async () => { fireEvent.click(within(terms()!).getByRole('checkbox')) })
    await act(async () => { fireEvent.click(button('Enable Cloud Storage', terms()!)) })
    await settle()
    // A closed Google popup shows nothing (§6.3).
    expect([localStorage.getItem(ACCEPT), within(dialog()!).queryByRole('alert')]).toEqual([null, null])
    await act(async () => { fireEvent.click(button('Sign in with Google')) })
    expect([!!terms(), H.popup.mock.calls.length]).toEqual([true, 1])
  })
})

describe('the Account dialog, signed in (§5) and signing out (§8.1)', () => {
  it('an interactive sign-in keeps the dialog open, switches it to "Account", and focus goes to the title again', async () => {
    localStorage.setItem(ACCEPT, TOS_VERSION)
    await signedOutPage()
    H.popup.mockImplementation(async () => { await H.listener!(A); return A })
    await open()
    await act(async () => { fireEvent.click(button('Sign in with Google')) })
    await settle()
    expect([title().textContent, document.activeElement === title()]).toEqual(['Account', true])
    expect(dialog()!.textContent).toContain('Ada Lovelace')
    expect(dialog()!.textContent).toContain('ada@example.com')
  })

  it('§6.3 spert/setup-failed: the acceptance record could not be written; the person stays signed in and is told', async () => {
    localStorage.setItem(ACCEPT, TOS_VERSION)
    await signedOutPage()
    H.write.mockRejectedValue(new Error('denied'))
    H.popup.mockImplementation(async () => { await H.listener!(A); return A })
    await open()
    await act(async () => { fireEvent.click(button('Sign in with Google')) })
    await settle()
    expect([title().textContent, within(dialog()!).getByRole('alert').textContent])
      .toEqual(['Account', "Signed in, but your agreement to the Terms couldn't be recorded. SPERT® Forecaster will try again next time."])
  })

  it('the identity card, the saved line, no candidates line when the phase reports none, Sign out and its hint', async () => {
    await signedInPage()
    await open()
    const d = dialog()!
    const ps = [...d.querySelectorAll('p')].map((p) => p.textContent)
    expect(ps).toEqual(['Ada Lovelace', 'ada@example.com', 'Your projects are saved to your account.', 'When you sign out, SPERT® Forecaster shows the projects saved in this browser.'])
    expect(within(d).getAllByRole('button').map((b) => b.textContent)).toEqual(['×', 'Sign out'])
  })

  it('the candidates line: counted → the count and "Review…"; only uncounted → "Review…" alone', async () => {
    await signedInPage()
    const review = vi.fn()
    act(() => setCandidates({ counted: 2, listed: 3, review, dismiss: vi.fn() }))
    await open()
    const line = () => dialog()!.querySelector('[data-account-line="candidates"]')
    expect(line()?.textContent).toBe("This browser has 2 projects that aren't in your account. Review…")
    fireEvent.click(button('Review…'))
    expect(review).toHaveBeenCalledTimes(1)
    act(() => setCandidates({ counted: 0, listed: 1, review, dismiss: vi.fn() }))
    expect(line()?.textContent).toBe('Review…')
    act(() => setCandidates(null))
    expect(line()).toBeNull()
  })

  it('Sign out with nothing pending: the dialog closes, focus is on the chip, the polite region announces it', async () => {
    await signedInPage()
    await open()
    await act(async () => { fireEvent.click(button('Sign out')) })
    await settle()
    expect([dialog(), document.activeElement, chip().getAttribute('aria-label')]).toEqual([null, chip(), 'Sign in'])
    const live = document.querySelector('[data-account-announcer]')!
    expect([live.getAttribute('aria-live'), live.textContent]).toEqual(['polite', 'Signed out. Showing the projects saved in this browser.'])
  })

  it('I9\'s question: three choices, "Stay signed in" focused; Escape stays; "Keep them…" signs out and holds (T14)', async () => {
    await signedInPage()
    act(() => { useProjectStore.setState({ projects: [{ id: 'p1', name: 'P' }], projectRoles: { p1: 'owner' } } as never) })
    void trackWrite({ kind: 'project', projectId: 'p1' }, Promise.reject(new Error('offline'))).catch(() => {})
    await open()
    await act(async () => { fireEvent.click(button('Sign out')) })
    await settle()
    const d = dialog()!
    expect(within(d).getByRole('group').textContent).toContain("Some changes haven't reached your account yet.")
    expect(within(d).getAllByRole('button').slice(1).map((b) => b.textContent)).toEqual(['Stay signed in', 'Keep them in this browser and sign out', 'Sign out anyway'])
    expect(document.activeElement?.textContent).toBe('Stay signed in')
    await press('Escape')
    expect([!!dialog(), within(dialog()!).queryByRole('group'), chip().getAttribute('aria-label')]).toEqual([true, null, 'Signed in as Ada. Open account.'])
    await act(async () => { fireEvent.click(button('Sign out')) })
    await settle()
    await act(async () => { fireEvent.click(button('Keep them in this browser and sign out')) })
    await settle()
    expect([dialog(), document.activeElement, chip().getAttribute('aria-label')]).toEqual([null, chip(), 'Sign in'])
    expect(Object.keys(localStorage).filter((k) => k.startsWith('spert_acct:unsent:uid-A:')).length).toBe(1)
  })
})
