// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// WI-3 condition 7: the event the REAL claim module dispatches is the event the REAL hook consumes. Only the callable
// (the network) and the hook's React-side neighbours are stood in for. Nothing else pins that the two sides agree on
// the settled event's name: each side's own tests would pass with either spelling.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import type { User } from 'firebase/auth'

const H = vi.hoisted(() => ({
  user: null as { uid: string } | null,
  call: vi.fn(),
}))

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/',
  useRouter: () => ({ replace: vi.fn() }),
}))
vi.mock('@/shared/providers/AuthProvider', () => ({
  useAuth: () => ({ user: H.user, isFirebaseAvailable: true, isLoading: false }),
}))
vi.mock('@/shared/state/project-store', () => ({
  useProjectStore: { getState: () => ({ projects: [] }) },
}))
vi.mock('@/shared/state/storage-mode-store', () => ({
  useStorageModeStore: { getState: () => ({ setMode: vi.fn() }) },
}))
vi.mock('@/lib/feature-flags', () => ({ INVITATIONS_ENABLED: true }))
vi.mock('@/shared/firebase/config', () => ({ functionsInstance: {} }))
vi.mock('@/shared/firebase/callables', () => ({ callClaimPendingInvitations: H.call }))

import { useInvitationLanding } from './useInvitationLanding'
import { claimPendingInvitationsAndNotify } from '@/shared/firebase/claimPendingInvitations'
import { claimErrorMessage, claimNoneMessage } from '@/features/auth/lib/claim-wording'

const SESSION_KEY = 'spert_invite_token'
const msUser = { uid: 'u1', email: 'student@ufl.edu', emailVerified: false } as unknown as User

/** Lands from an invite link, signs in, and lets the real module run the (stood-in) callable to its answer. */
async function landSignInAndClaim() {
  sessionStorage.setItem(SESSION_KEY, 'tok-abc')
  const hook = renderHook(() => useInvitationLanding())
  expect(hook.result.current.state).toBe('pre_auth')
  H.user = { uid: 'u1' }
  hook.rerender()
  expect(hook.result.current.state).toBe('claiming')
  await act(async () => {
    claimPendingInvitationsAndNotify(msUser)
    await new Promise<void>((r) => setTimeout(r, 0))
  })
  return hook
}

beforeEach(() => {
  sessionStorage.clear()
  H.user = null
  H.call.mockReset()
})

afterEach(() => vi.restoreAllMocks())

describe('the real claim module drives the real hook (condition 7)', () => {
  it('an empty answer for a Microsoft sign-in (emailVerified false) reaches failed, naming the address', async () => {
    H.call.mockResolvedValue({ claimed: [] })
    const { result } = await landSignInAndClaim()
    expect(H.call).toHaveBeenCalledTimes(1)
    expect(result.current.state).toBe('failed')
    expect(result.current.failureMessage).toBe(claimNoneMessage('student@ufl.edu'))
    expect(sessionStorage.getItem(SESSION_KEY)).toBeNull()
  })

  it('a rejection reaches failed with its code\'s wording', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    H.call.mockRejectedValue({ code: 'functions/unauthenticated' })
    const { result } = await landSignInAndClaim()
    expect(result.current.state).toBe('failed')
    expect(result.current.failureMessage).toBe(claimErrorMessage('functions/unauthenticated'))
  })

  it('rows for this app reach claimed', async () => {
    H.call.mockResolvedValue({ claimed: [{ appId: 'spertforecaster', modelId: 'p1', modelName: 'Atlas' }] })
    const { result } = await landSignInAndClaim()
    expect(result.current.state).toBe('claimed')
    expect(result.current.claimedNames).toEqual(['Atlas'])
  })
})
