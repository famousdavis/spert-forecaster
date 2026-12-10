// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// The account module's words as Forecaster renders them (ACCT26 step 3; ACCOUNT-CONTRACT §13, D17, §6.1, §6.3, T7, T11):
// - one Segments renderer: every ® and ™ is `.sf-mark.sf-mark--inline`, every legal link the module's address in a new
//   tab; every module function that returns segments for Forecaster's words is rendered here;
// - the chip's server render (T7): Restoring with Firebase in the build, Signed out without;
// - the Terms dialog's words and gating;
// - T11: ONE hook, `useSignIn`, gives §6.3's words for every code; the Account dialog and the invitation banner both
//   call it, and nothing else shows a sign-in error.
import { describe, it, expect, afterEach, vi } from 'vitest'
import { act, cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react'
import { renderToString } from 'react-dom/server'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

const H = vi.hoisted(() => ({ signIn: vi.fn(), signingIn: null as null | string }))
vi.mock('@/shared/providers/AuthProvider', () => ({
  useAuth: () => ({ user: null, isFirebaseAvailable: true, signIn: H.signIn, signingIn: H.signingIn }),
}))
vi.mock('@/features/auth/hooks/useInvitationLanding', () => ({
  useInvitationLanding: () => ({ state: 'pre_auth', claimedNames: [], claimedElsewhereApps: [], failureMessage: null, dismiss: vi.fn() }),
}))

import * as M from '@/shared/lib/spert-account'
import { FC_WORDS } from '../lib/words'
import { Segments } from '../components/Segments'
import { TermsDialog } from '../components/TermsDialog'
import { AccountChip } from '../components/AccountChip'
import { useSignIn } from '../hooks/useSignIn'
import { InvitationBanner } from '@/shell/components/InvitationBanner'
import { TOS_LS_KEY, TOS_VERSION } from '@/features/auth/lib/tos'

afterEach(() => { cleanup(); vi.unstubAllEnvs(); localStorage.clear(); H.signIn.mockReset() })

const w = FC_WORDS
/** Every module call that returns segments, with Forecaster's words. */
const SEGMENT_CALLS: [string, () => M.Segments][] = [
  ['markSegments', () => M.markSegments(w.title)],
  ['accountSignedOutText', () => M.accountSignedOutText(w)],
  ['signOutHint', () => M.signOutHint(w)],
  ['termsSentence', () => M.termsSentence(w)],
  ['signInErrorMessage', () => M.signInErrorMessage(M.SETUP_FAILED, 'google', w) ?? []],
  ['firstVisitText', () => M.firstVisitText(w)],
  ['unreachableText', () => M.unreachableText(w)],
  ['invitationSignedOutText', () => M.invitationSignedOutText(w)],
  ['aboutUntilSignInText', () => M.aboutUntilSignInText(w, true)],
  ['aboutWhenSignedInText', () => M.aboutWhenSignedInText(w)],
  ['helpCenterLine', () => M.helpCenterLine('1 Jan 2027', w)],
]
/** Functions that return plain strings, or take no words: they need no renderer. */
const NOT_SEGMENTS = new Set([
  'plainText', 'pluralNoun', 'reorderName', 'chipFirstName', 'accountFullName', 'chipAccessibleName', 'accountSavedText',
  'candidatesText', 'uploadTitle', 'uploadText', 'lastEdited', 'createdOn', 'unsentChangesTo', 'fromSharedItem', 'moveButton',
  'movedText', 'settingChangedText', 'couldNotMoveText', 'movedLine', 'signedOutAnnouncement', 'termsSignOutNotice',
  'signedOutElsewhereNotice', 'aboutHeldText',
])

describe('Segments: one renderer, inline marks, legal links (§13, D17)', () => {
  it('covers every exported function of the module (a new one must be rendered here or listed as plain)', () => {
    const fns = Object.entries(M).filter(([, v]) => typeof v === 'function').map(([k]) => k).sort()
    const covered = new Set([...SEGMENT_CALLS.map(([k]) => k), ...NOT_SEGMENTS])
    expect(fns.filter((f) => !covered.has(f))).toEqual([])
  })

  it.each(SEGMENT_CALLS)('%s: every ® / ™ is .sf-mark.sf-mark--inline alone; no loose mark; the text is plainText', (_n, call) => {
    const segs = call()
    const { container } = render(<p><Segments value={segs} /></p>)
    const p = container.firstElementChild!
    expect(p.textContent).toBe(M.plainText(segs))
    const marks = [...p.querySelectorAll('span')]
    expect(marks.every((m) => m.className === 'sf-mark sf-mark--inline' && /^[®™]$/.test(m.textContent ?? ''))).toBe(true)
    const loose = [...p.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent ?? '').join('')
    expect(loose).not.toMatch(/[®™]/)
    expect(marks.length).toBe(segs.filter((s) => typeof s === 'object' && 'mark' in s).length)
  })

  it('a title with a mark renders it inline (must-find: Forecaster\'s title has one)', () => {
    const { container } = render(<Segments value={M.markSegments(w.title)} />)
    expect(container.innerHTML).toBe('SPERT<span class="sf-mark sf-mark--inline">®</span> Forecaster')
  })

  it('the legal links: the module\'s addresses, a new tab, noopener noreferrer, the caller\'s link class', () => {
    render(<p><Segments value={M.termsSentence(w)} linkClassName="x-link" /></p>)
    const links = screen.getAllByRole('link').map((a) => [a.textContent, a.getAttribute('href'), a.getAttribute('target'), a.getAttribute('rel'), a.className])
    expect(links).toEqual([
      ['Terms of Service', 'https://spertsuite.com/TOS.pdf', '_blank', 'noopener noreferrer', 'x-link'],
      ['Privacy Policy', 'https://spertsuite.com/PRIVACY.pdf', '_blank', 'noopener noreferrer', 'x-link'],
    ])
  })
})

describe('T7: the chip\'s server render (useSyncExternalStore\'s server snapshot)', () => {
  const name = (html: string) => /aria-label="([^"]*)"/.exec(html)?.[1]
  it('with Firebase in the build: Restoring, aria-disabled, marked', () => {
    vi.stubEnv('NEXT_PUBLIC_FIREBASE_API_KEY', 'k')
    vi.stubEnv('NEXT_PUBLIC_FIREBASE_PROJECT_ID', 'p')
    const html = renderToString(<AccountChip onOpen={() => {}} />)
    expect([name(html), html.includes('aria-disabled="true"'), html.includes('data-sf-account="1"')]).toEqual(['Account, checking sign-in', true, true])
  })
  it('with no Firebase: Signed out at once, aria-haspopup="dialog", marked', () => {
    vi.stubEnv('NEXT_PUBLIC_FIREBASE_API_KEY', '')
    const html = renderToString(<AccountChip onOpen={() => {}} />)
    expect([name(html), html.includes('aria-haspopup="dialog"'), html.includes('data-sf-account="1"')]).toEqual(['Sign in', true, true])
  })
})

describe('the Terms dialog (§6.1)', () => {
  it('the module\'s words, its links inline, role dialog and modal, Enable disabled until ticked, a ×', () => {
    render(<TermsDialog onAccept={vi.fn()} onCancel={vi.fn()} />)
    const d = screen.getByRole('dialog', { name: 'Enable Cloud Storage' })
    expect(d.getAttribute('aria-modal')).toBe('true')
    expect(d.querySelector('p')!.textContent).toBe('Cloud Storage stores your project planning data in Firebase/Firestore on Google Cloud. Use is governed by the Terms of Service and Privacy Policy for SPERT® Suite web apps.')
    expect(within(d.querySelector('p')!).getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual(['https://spertsuite.com/TOS.pdf', 'https://spertsuite.com/PRIVACY.pdf'])
    expect(d.querySelector('label')!.textContent).toBe('I have read and agree to the Terms of Service and Privacy Policy.')
    expect(within(d).getAllByRole('button').map((b) => [b.textContent, b.hasAttribute('disabled')])).toEqual([['×', false], ['Cancel', false], ['Enable Cloud Storage', true]])
    fireEvent.click(within(d).getByRole('checkbox'))
    expect(within(d).getByRole('button', { name: 'Enable Cloud Storage' }).hasAttribute('disabled')).toBe(false)
  })

  it.each([
    ['Escape', () => fireEvent.keyDown(document.activeElement!, { key: 'Escape' })],
    ['×', () => fireEvent.click(screen.getByRole('button', { name: 'Close' }))],
    ['Cancel', () => fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))],
  ])('%s cancels', (_n, how) => {
    const onCancel = vi.fn()
    const onAccept = vi.fn()
    render(<TermsDialog onAccept={onAccept} onCancel={onCancel} />)
    how()
    expect([onCancel.mock.calls.length, onAccept.mock.calls.length]).toEqual([1, 0])
  })
})

describe('T11: one hook gives §6.3\'s words for every code', () => {
  const CODES: [string, M.Provider][] = [
    ['auth/popup-blocked', 'google'], ['auth/network-request-failed', 'microsoft'], ['auth/too-many-requests', 'google'],
    ['auth/unauthorized-domain', 'google'], ['auth/account-exists-with-different-credential', 'microsoft'],
    ['auth/popup-closed-by-user', 'microsoft'], ['auth/popup-closed-by-user', 'google'], ['auth/cancelled-popup-request', 'google'],
    ['auth/internal-error', 'google'], ['unknown', 'microsoft'],
  ]
  it.each(CODES)('%s (%s): exactly signInErrorMessage, never the raw code', async (code, provider) => {
    localStorage.setItem(TOS_LS_KEY, TOS_VERSION)
    H.signIn.mockResolvedValue({ ok: false, code, error: { code } })
    const { result } = renderHook(() => useSignIn())
    await act(async () => { result.current.signIn(provider) })
    expect(result.current.error).toEqual(M.signInErrorMessage(code, provider, FC_WORDS))
  })

  it('the Account dialog and the invitation banner both call it, once each, and hand it to SignInChoices; nothing else shows a sign-in error', () => {
    const SRC = join(import.meta.dirname, '..', '..', '..')
    const files = (d: string): string[] => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? files(p) : [p] })
    const source = files(SRC).filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))
    const rel = (f: string) => relative(SRC, f).split('\\').join('/')
    const callers = source.filter((f) => /=\s*useSignIn\(\)/.test(readFileSync(f, 'utf8'))).map(rel).sort()
    expect(callers).toEqual(['features/account/components/AccountDialog.tsx', 'shell/components/InvitationBanner.tsx'])
    for (const f of callers) {
      const s = readFileSync(join(SRC, f), 'utf8')
      expect([s.split('= useSignIn()').length - 1, /<SignInChoices control=\{control\} \/>/.test(s)], f).toEqual([1, true])
    }
    // The words come from one call site: the hook. (Must-find: it is there.)
    const naming = source.filter((f) => /signInErrorMessage\(/.test(readFileSync(f, 'utf8'))).map(rel).sort()
    expect(naming).toEqual(['features/account/components/AccountSignedIn.tsx', 'features/account/hooks/useSignIn.ts', 'shared/lib/spert-account.ts'])
  })

  it('the banner shows the hook\'s words through the same SignInChoices (behavioural)', async () => {
    localStorage.setItem(TOS_LS_KEY, TOS_VERSION)
    H.signIn.mockResolvedValue({ ok: false, code: 'auth/too-many-requests', error: {} })
    render(<InvitationBanner />)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Sign in with Microsoft' })) })
    expect(screen.getByRole('alert').textContent).toBe(M.plainText(M.signInErrorMessage('auth/too-many-requests', 'microsoft', FC_WORDS)!))
  })
})
