// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// v0.54.4 (WI-3): what each state says, and the live region (R8) that announces it. The frame's classes are pinned by
// notices.frame.test.tsx and the "✕" by frame-cleanup-items.test.tsx F2; this file pins the words.

import { describe, it, expect, afterEach, vi } from 'vitest'
import { cleanup, render, screen, fireEvent } from '@testing-library/react'

const H = vi.hoisted(() => ({
  state: 'idle' as 'idle' | 'pre_auth' | 'claiming' | 'claimed' | 'claimed_elsewhere' | 'failed',
  names: ['Atlas'] as string[],
  apps: ['SPERT Story Map'] as string[],
  failure: null as string | null,
  dismiss: vi.fn(),
}))

vi.mock('@/features/auth/hooks/useInvitationLanding', () => ({
  useInvitationLanding: () => ({
    state: H.state,
    claimedNames: H.names,
    claimedElsewhereApps: H.apps,
    failureMessage: H.failure,
    dismiss: H.dismiss,
  }),
}))
vi.mock('@/shared/providers/AuthProvider', () => ({
  useAuth: () => ({ user: null, isFirebaseAvailable: true, signIn: vi.fn(), signingIn: null }),
}))

import { InvitationBanner } from './InvitationBanner'

const live = () => screen.getByTestId('invitation-live')

afterEach(() => {
  cleanup()
  H.names = ['Atlas']
  H.apps = ['SPERT Story Map']
  H.failure = null
  H.dismiss.mockClear()
})

describe('InvitationBanner — each state, and the live region that announces it (R8)', () => {
  it('idle renders nothing', () => {
    H.state = 'idle'
    const { container } = render(<InvitationBanner />)
    expect(container.firstChild).toBeNull()
  })

  it('pre_auth: the invitation and sign-in; the live region is present and silent', () => {
    H.state = 'pre_auth'
    render(<InvitationBanner />)
    // ACCT26 (§10): the module's words, the title's ® as the inline mark.
    const p = screen.getByText(/You've been invited to a SPERT/)
    expect(p.textContent).toBe("You've been invited to a SPERT® Forecaster project. Sign in with the email address that received this invitation.")
    expect(p.querySelector('span')?.className).toBe('sf-mark sf-mark--inline')
    expect(live().getAttribute('aria-live')).toBe('polite')
    expect(live().textContent).toBe('')
  })

  it('claiming: "Verifying invitation…"', () => {
    H.state = 'claiming'
    render(<InvitationBanner />)
    expect(live().textContent).toBe('Verifying invitation…')
    expect(screen.getAllByText('Verifying invitation…')).toHaveLength(2)
  })

  it('claimed: this app\'s names, and no local-mode hint (ACCT26 §10: every local-mode tail is deleted)', () => {
    H.state = 'claimed'
    H.names = ['Atlas', 'Borealis']
    render(<InvitationBanner />)
    expect(live().textContent).toBe("You've been added to: Atlas, Borealis")
    expect(screen.getByText('Atlas, Borealis').tagName).toBe('STRONG')
    expect(screen.queryByText(/Switch to Cloud Storage/)).toBeNull()
  })

  it('claimed_elsewhere: names the other app, and no local-mode hint (the project is not here)', () => {
    H.state = 'claimed_elsewhere'
    H.apps = ['SPERT Story Map']
    render(<InvitationBanner />)
    const sentence =
      'Your invitation was accepted in SPERT Story Map, not in SPERT Forecaster. Open SPERT Story Map to see it.'
    expect(live().textContent).toBe(sentence)
    expect(screen.getAllByText(sentence)).toHaveLength(2)
    expect(screen.queryByText(/Switch to Cloud Storage/)).toBeNull()
  })

  it('failed: the hook\'s failure sentence', () => {
    H.state = 'failed'
    H.failure = 'No pending invitation was found for a@b.edu. Check …'
    render(<InvitationBanner />)
    expect(live().textContent).toBe(H.failure)
    expect(screen.getAllByText(H.failure)).toHaveLength(2)
  })

  it('the live region is one element that survives a transition (so the change is announced)', () => {
    H.state = 'pre_auth'
    const { rerender } = render(<InvitationBanner />)
    const before = live()
    H.state = 'claiming'
    rerender(<InvitationBanner />)
    expect(live()).toBe(before)
    H.state = 'failed'
    H.failure = 'Refused.'
    rerender(<InvitationBanner />)
    expect(live()).toBe(before)
    expect(before.textContent).toBe('Refused.')
  })

  it.each(['claiming', 'claimed', 'claimed_elsewhere', 'failed'] as const)(
    '%s: one "✕" named "Dismiss", not the frame\'s dismiss, which dismisses',
    (state) => {
      H.state = state
      render(<InvitationBanner />)
      const x = screen.getByRole('button', { name: 'Dismiss' })
      expect(x.textContent).toBe('✕')
      expect(x.classList.contains('sf-notice-dismiss')).toBe(false)
      fireEvent.click(x)
      expect(H.dismiss).toHaveBeenCalledTimes(1)
    }
  )
})
