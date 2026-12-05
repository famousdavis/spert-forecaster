// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'

// --- Module mocks ---
//
// next/navigation: control searchParams + capture router.replace calls
// AuthProvider: control user + isFirebaseAvailable per test
// Zustand stores: minimal stand-ins exposing only the state methods the hook reads
// feature-flags: hot-swappable via vi.hoisted; default to ON for assertion ergonomics
//
// All hot-swap state goes through `vi.hoisted` so it's defined before module
// graph evaluation (captureInviteTokenFromUrl in inviteCapture.ts runs at
// module load and reads INVITATIONS_ENABLED — without hoisted state we'd hit
// the TDZ on the `let` declarations).

const hoisted = vi.hoisted(() => ({
  mockReplace: vi.fn(),
  mockSearchParams: new URLSearchParams(),
  mockUser: null as { uid: string } | null,
  mockFirebaseAvailable: true,
  mockProjectCount: 0,
  mockSetMode: vi.fn(),
  mockFlag: true,
}))

const mockReplace = hoisted.mockReplace
const mockSearchParams = hoisted.mockSearchParams
const mockSetMode = hoisted.mockSetMode

vi.mock('next/navigation', () => ({
  useSearchParams: () => hoisted.mockSearchParams,
  usePathname: () => '/',
  useRouter: () => ({ replace: hoisted.mockReplace }),
}))

vi.mock('@/shared/providers/AuthProvider', () => ({
  useAuth: () => ({
    user: hoisted.mockUser,
    isFirebaseAvailable: hoisted.mockFirebaseAvailable,
    isLoading: false,
    signInWithGoogle: vi.fn(),
    signInWithMicrosoft: vi.fn(),
    signOut: vi.fn(),
  }),
}))

vi.mock('@/shared/state/project-store', () => ({
  useProjectStore: {
    getState: () => ({
      projects: new Array(hoisted.mockProjectCount).fill({}),
    }),
  },
}))

vi.mock('@/shared/state/storage-mode-store', () => ({
  useStorageModeStore: {
    getState: () => ({ setMode: hoisted.mockSetMode }),
  },
}))

vi.mock('@/lib/feature-flags', () => ({
  get INVITATIONS_ENABLED() {
    return hoisted.mockFlag
  },
}))

// Imported AFTER mocks so its deps resolve to the stand-ins above.
import { useInvitationLanding } from './useInvitationLanding'
import { CLAIM_TIMEOUT_MESSAGE, claimNoneMessage, claimErrorMessage } from '@/features/auth/lib/claim-wording'
import { INVITE_CLAIM_SETTLED_EVENT, type InviteClaimSettledDetail } from '@/shared/firebase/types'

const SESSION_KEY = 'spert_invite_token'

function dispatchModelsChanged(claimed: { appId: string; modelId: string; modelName: string }[]) {
  act(() => {
    window.dispatchEvent(new CustomEvent('spert:models-changed', { detail: { claimed } }))
  })
}

function dispatchSettled(detail: InviteClaimSettledDetail) {
  act(() => {
    window.dispatchEvent(new CustomEvent(INVITE_CLAIM_SETTLED_EVENT, { detail }))
  })
}

function signIn(rerender: () => void, uid = 'user-1') {
  hoisted.mockUser = { uid }
  rerender()
}

function setSearchParams(query: string) {
  const next = new URLSearchParams(query)
  // Mutate the shared instance in place so the mocked getter returns the new value.
  for (const k of Array.from(mockSearchParams.keys())) mockSearchParams.delete(k)
  for (const [k, v] of next) mockSearchParams.append(k, v)
  // Sync window.location for captureInviteTokenFromUrl reads (Lesson 58).
  window.history.replaceState({}, '', query ? `/?${query}` : '/')
  // Mirror the module-load capture: in production, captureInviteTokenFromUrl
  // would read window.location.search and write SESSION_KEY here. The hook's
  // lazy useState initializer (Lesson 66) reads sessionStorage at mount, so
  // the test setup must populate it before renderHook runs.
  const inviteToken = next.get('invite')
  if (inviteToken && hoisted.mockFlag) {
    sessionStorage.setItem(SESSION_KEY, inviteToken)
  }
}

beforeEach(() => {
  mockReplace.mockClear()
  mockSetMode.mockClear()
  setSearchParams('')
  sessionStorage.clear()
  hoisted.mockUser = null
  hoisted.mockFirebaseAvailable = true
  hoisted.mockProjectCount = 0
  hoisted.mockFlag = true
})

afterEach(() => {
  vi.useRealTimers()
})

describe('useInvitationLanding — flag off', () => {
  beforeEach(() => {
    hoisted.mockFlag = false
  })

  it('stays idle and never touches sessionStorage even with ?invite= in URL', () => {
    setSearchParams('invite=tok-123')
    const { result } = renderHook(() => useInvitationLanding())
    expect(result.current.state).toBe('idle')
    expect(sessionStorage.getItem(SESSION_KEY)).toBeNull()
    expect(mockReplace).not.toHaveBeenCalled()
    expect(mockSetMode).not.toHaveBeenCalled()
  })
})

describe('useInvitationLanding — URL capture (Effect 1)', () => {
  it('captures ?invite=, strips param, sessions the token, transitions to pre_auth', () => {
    setSearchParams('invite=tok-abc')
    const { result } = renderHook(() => useInvitationLanding())
    expect(result.current.state).toBe('pre_auth')
    expect(sessionStorage.getItem(SESSION_KEY)).toBe('tok-abc')
    expect(mockReplace).toHaveBeenCalledWith('/', { scroll: false })
  })

  it('preserves other query params when stripping invite=', () => {
    setSearchParams('invite=tok-abc&tab=settings')
    renderHook(() => useInvitationLanding())
    expect(mockReplace).toHaveBeenCalledWith('/?tab=settings', { scroll: false })
  })

  it('flips storage mode to cloud when local has zero projects', () => {
    setSearchParams('invite=tok-abc')
    hoisted.mockProjectCount = 0
    renderHook(() => useInvitationLanding())
    expect(mockSetMode).toHaveBeenCalledWith('cloud')
  })

  it('does NOT flip storage mode when local projects exist (C1 gate)', () => {
    setSearchParams('invite=tok-abc')
    hoisted.mockProjectCount = 2
    renderHook(() => useInvitationLanding())
    expect(mockSetMode).not.toHaveBeenCalled()
  })

  it('does NOT flip storage mode when Firebase is unavailable', () => {
    setSearchParams('invite=tok-abc')
    hoisted.mockFirebaseAvailable = false
    renderHook(() => useInvitationLanding())
    expect(mockSetMode).not.toHaveBeenCalled()
  })

  it('restores from sessionStorage post-OAuth redirect (no URL param)', () => {
    sessionStorage.setItem(SESSION_KEY, 'tok-from-redirect')
    const { result } = renderHook(() => useInvitationLanding())
    expect(result.current.state).toBe('pre_auth')
    expect(mockReplace).not.toHaveBeenCalled()
  })

  it('stays idle when no URL param and no session token', () => {
    const { result } = renderHook(() => useInvitationLanding())
    expect(result.current.state).toBe('idle')
  })
})

describe('useInvitationLanding — claimed transition (Effect 3)', () => {
  it('transitions to claimed on spert:models-changed with names', () => {
    sessionStorage.setItem(SESSION_KEY, 'tok-abc')
    const { result } = renderHook(() => useInvitationLanding())
    expect(result.current.state).toBe('pre_auth')

    dispatchModelsChanged([
      { appId: 'spertforecaster', modelId: 'p1', modelName: 'Atlas' },
      { appId: 'spertforecaster', modelId: 'p2', modelName: 'Borealis' },
    ])

    expect(result.current.state).toBe('claimed')
    expect(result.current.claimedNames).toEqual(['Atlas', 'Borealis'])
    expect(sessionStorage.getItem(SESSION_KEY)).toBeNull()
  })

  it('transitions from idle directly when event arrives without prior pre_auth (N1)', () => {
    const { result } = renderHook(() => useInvitationLanding())
    expect(result.current.state).toBe('idle')

    dispatchModelsChanged([{ appId: 'spertforecaster', modelId: 'p1', modelName: 'Solo' }])

    expect(result.current.state).toBe('claimed')
    expect(result.current.claimedNames).toEqual(['Solo'])
  })

  it('ignores empty claimed array', () => {
    sessionStorage.setItem(SESSION_KEY, 'tok-abc')
    const { result } = renderHook(() => useInvitationLanding())
    dispatchModelsChanged([])
    expect(result.current.state).toBe('pre_auth')
    expect(sessionStorage.getItem(SESSION_KEY)).toBe('tok-abc')
  })

  // v0.54.5 (WI-3 ruling R9): changed on purpose. It expected a blank name to be dropped (['Real']); a blank name is now
  // shown as "Untitled", landing's own fallback, so every project the claim added is named.
  it('shows a blank modelName as Untitled (R9)', () => {
    const { result } = renderHook(() => useInvitationLanding())
    dispatchModelsChanged([
      { appId: 'spertforecaster', modelId: 'p1', modelName: '' },
      { appId: 'spertforecaster', modelId: 'p2', modelName: 'Real' },
    ])
    expect(result.current.claimedNames).toEqual(['Untitled', 'Real'])
  })
})

describe('useInvitationLanding — dismiss', () => {
  it('clears state and sessionStorage', () => {
    sessionStorage.setItem(SESSION_KEY, 'tok-abc')
    const { result } = renderHook(() => useInvitationLanding())
    expect(result.current.state).toBe('pre_auth')

    act(() => {
      result.current.dismiss()
    })

    expect(result.current.state).toBe('idle')
    expect(result.current.claimedNames).toEqual([])
    expect(sessionStorage.getItem(SESSION_KEY)).toBeNull()
  })
})

describe('useInvitationLanding — 30s grace timer (Effect 2)', () => {
  it('happy path: claimed event arrives before timeout, state transitions to claimed (timer cleared)', () => {
    vi.useFakeTimers()
    sessionStorage.setItem(SESSION_KEY, 'tok-abc')

    const { result, rerender } = renderHook(() => useInvitationLanding())
    expect(result.current.state).toBe('pre_auth')

    // user becomes non-null while in pre_auth — Effect 2 starts the timer
    hoisted.mockUser = { uid: 'user-1' }
    rerender()

    // Advance 5s — still within grace window
    act(() => {
      vi.advanceTimersByTime(5000)
    })

    // Event arrives — should transition to claimed BEFORE timeout fires
    dispatchModelsChanged([
      { appId: 'spertforecaster', modelId: 'p1', modelName: 'Atlas' },
    ])
    expect(result.current.state).toBe('claimed')

    // Run remaining timer — must be a no-op (cleanup cleared it)
    act(() => {
      vi.advanceTimersByTime(30000)
    })
    expect(result.current.state).toBe('claimed')
  })

  // v0.54.4 (WI-3, GAP-1): rewritten on purpose. It expected a silent fall back to `idle`; the timer is now the last
  // resort and says so, as `failed` with the timeout wording, consuming the key.
  it('timeout path: after CLAIM_GRACE_MS (30s) with no event, fails with the timeout wording', () => {
    vi.useFakeTimers()
    sessionStorage.setItem(SESSION_KEY, 'tok-abc')

    const { result, rerender } = renderHook(() => useInvitationLanding())
    hoisted.mockUser = { uid: 'user-1' }
    rerender()

    act(() => {
      vi.advanceTimersByTime(29_999)
    })
    expect(result.current.state).toBe('claiming')

    act(() => {
      vi.advanceTimersByTime(1)
    })

    expect(result.current.state).toBe('failed')
    expect(result.current.failureMessage).toBe(CLAIM_TIMEOUT_MESSAGE)
    expect(sessionStorage.getItem(SESSION_KEY)).toBeNull()
  })

  // v0.54.4 (WI-3, ruling R2): rewritten on purpose. It expected sign-out to keep `pre_auth` and the key; but sign-in
  // now moves to `claiming`, and a kept state with the key gone handed the next person in this tab a false
  // "couldn't confirm" 30 s later. Sign-out mid-claim now goes to `idle` and consumes the key (MyScrumBudget's 2b).
  it('H2 sign-out behavior: user goes null while claiming → idle, key consumed, the timer never fires', () => {
    vi.useFakeTimers()
    sessionStorage.setItem(SESSION_KEY, 'tok-abc')

    const { result, rerender } = renderHook(() => useInvitationLanding())
    hoisted.mockUser = { uid: 'user-1' }
    rerender()
    expect(result.current.state).toBe('claiming')

    hoisted.mockUser = null
    rerender()
    expect(result.current.state).toBe('idle')
    expect(sessionStorage.getItem(SESSION_KEY)).toBeNull()

    // The next person signs in on this tab: nothing to claim for them, and no timer.
    hoisted.mockUser = { uid: 'user-2' }
    rerender()
    act(() => {
      vi.advanceTimersByTime(60_000)
    })
    expect(result.current.state).toBe('idle')
    expect(result.current.failureMessage).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// v0.54.4 (WI-3): Microsoft sign-ins accept invitations; the banner reports every answer.
// ---------------------------------------------------------------------------

describe('WI-3 — the sign-in edge', () => {
  it('pre_auth → claiming when the user signs in', () => {
    sessionStorage.setItem(SESSION_KEY, 'tok-abc')
    const { result, rerender } = renderHook(() => useInvitationLanding())
    expect(result.current.state).toBe('pre_auth')
    signIn(rerender)
    expect(result.current.state).toBe('claiming')
    expect(result.current.failureMessage).toBeNull()
  })

  it('a sign-in without the key stays idle (no claiming, no timer)', () => {
    vi.useFakeTimers()
    const { result, rerender } = renderHook(() => useInvitationLanding())
    signIn(rerender)
    act(() => {
      vi.advanceTimersByTime(60_000)
    })
    expect(result.current.state).toBe('idle')
  })
})

describe('WI-3 — the filter key is the claim callable\'s appId, spertforecaster (condition 5)', () => {
  it('rows only for another app → claimed_elsewhere, naming it; the key is consumed', () => {
    sessionStorage.setItem(SESSION_KEY, 'tok-abc')
    const { result } = renderHook(() => useInvitationLanding())
    dispatchModelsChanged([{ appId: 'spertstorymap', modelId: 'm1', modelName: 'Their Product' }])
    expect(result.current.state).toBe('claimed_elsewhere')
    expect(result.current.claimedElsewhereApps).toEqual(['SPERT Story Map'])
    expect(result.current.claimedNames).toEqual([])
    expect(sessionStorage.getItem(SESSION_KEY)).toBeNull()
  })

  it('a mixed answer is claimed, with this app\'s names only', () => {
    const { result } = renderHook(() => useInvitationLanding())
    dispatchModelsChanged([
      { appId: 'spertstorymap', modelId: 'm1', modelName: 'Their Product' },
      { appId: 'spertforecaster', modelId: 'p1', modelName: 'Ours' },
    ])
    expect(result.current.state).toBe('claimed')
    expect(result.current.claimedNames).toEqual(['Ours'])
  })

  it('a row carrying the consent id (TOS_APP_ID, spert-forecaster) is not this app\'s', () => {
    const { result } = renderHook(() => useInvitationLanding())
    dispatchModelsChanged([{ appId: 'spert-forecaster', modelId: 'p1', modelName: 'Ours' }])
    expect(result.current.state).toBe('claimed_elsewhere')
    expect(result.current.claimedElsewhereApps).toEqual(['spert-forecaster'])
  })

  it('app names are de-duplicated, in claim order (R4)', () => {
    const { result } = renderHook(() => useInvitationLanding())
    dispatchModelsChanged([
      { appId: 'spertscheduler', modelId: 's1', modelName: 'A' },
      { appId: 'spertstorymap', modelId: 'm1', modelName: 'B' },
      { appId: 'spertscheduler', modelId: 's2', modelName: 'C' },
    ])
    expect(result.current.claimedElsewhereApps).toEqual(['SPERT Scheduler', 'SPERT Story Map'])
  })

  it('an app id the map does not know is shown raw (R5)', () => {
    const { result } = renderHook(() => useInvitationLanding())
    dispatchModelsChanged([{ appId: 'spertfuture', modelId: 'f1', modelName: 'F' }])
    expect(result.current.claimedElsewhereApps).toEqual(['spertfuture'])
  })

  it('claimed_elsewhere is not gated on the key (R1): a sign-in without the link hears about a real acceptance', () => {
    const { result } = renderHook(() => useInvitationLanding())
    expect(result.current.state).toBe('idle')
    dispatchModelsChanged([{ appId: 'spertstorymap', modelId: 'm1', modelName: 'P' }])
    expect(result.current.state).toBe('claimed_elsewhere')
  })
})

describe('WI-3 — failures are gated on the invite key, never on the state (condition 6, R1)', () => {
  it('no key: a settlement changes nothing, from idle or from claimed', () => {
    const { result } = renderHook(() => useInvitationLanding())
    dispatchSettled({ outcome: 'none', email: 'a@b.edu' })
    expect(result.current.state).toBe('idle')
    dispatchSettled({ outcome: 'error', code: 'functions/unauthenticated' })
    expect(result.current.state).toBe('idle')

    dispatchModelsChanged([{ appId: 'spertforecaster', modelId: 'p1', modelName: 'Solo' }])
    dispatchSettled({ outcome: 'none', email: 'a@b.edu' })
    expect(result.current.state).toBe('claimed')
    expect(result.current.failureMessage).toBeNull()
  })

  it('none, with the key → failed, naming the address; the key is consumed', () => {
    sessionStorage.setItem(SESSION_KEY, 'tok-abc')
    const { result, rerender } = renderHook(() => useInvitationLanding())
    signIn(rerender)
    dispatchSettled({ outcome: 'none', email: 'student@ufl.edu' })
    expect(result.current.state).toBe('failed')
    expect(result.current.failureMessage).toBe(claimNoneMessage('student@ufl.edu'))
    expect(result.current.failureMessage).toContain('student@ufl.edu')
    expect(sessionStorage.getItem(SESSION_KEY)).toBeNull()
  })

  it('none with no email → "the account you signed in with" (R4b)', () => {
    sessionStorage.setItem(SESSION_KEY, 'tok-abc')
    const { result, rerender } = renderHook(() => useInvitationLanding())
    signIn(rerender)
    dispatchSettled({ outcome: 'none', email: null })
    expect(result.current.failureMessage).toBe(
      'No pending invitation was found for the account you signed in with. If you have already accepted it, you should already have access. Otherwise, check that this is the address the invitation was sent to, or ask the person who invited you to send a new one.'
    )
  })

  it.each([
    'functions/failed-precondition',
    'functions/unauthenticated',
    'functions/unavailable',
    'functions/internal',
    'functions/deadline-exceeded',
  ])('error %s, with the key → failed with that code\'s own wording', (code) => {
    sessionStorage.setItem(SESSION_KEY, 'tok-abc')
    const { result, rerender } = renderHook(() => useInvitationLanding())
    signIn(rerender)
    dispatchSettled({ outcome: 'error', code })
    expect(result.current.state).toBe('failed')
    expect(result.current.failureMessage).toBe(claimErrorMessage(code))
    expect(result.current.failureMessage).not.toBe(CLAIM_TIMEOUT_MESSAGE)
  })

  it('an unmapped code gets the timeout wording', () => {
    sessionStorage.setItem(SESSION_KEY, 'tok-abc')
    const { result, rerender } = renderHook(() => useInvitationLanding())
    signIn(rerender)
    dispatchSettled({ outcome: 'error', code: 'functions/permission-denied' })
    expect(result.current.failureMessage).toBe(CLAIM_TIMEOUT_MESSAGE)
  })

  it('ordering trap: the answer arrives while still pre_auth (the claim fires before setUser) → failed, and sign-in never overwrites it', () => {
    vi.useFakeTimers()
    sessionStorage.setItem(SESSION_KEY, 'tok-abc')
    const { result, rerender } = renderHook(() => useInvitationLanding())
    expect(result.current.state).toBe('pre_auth')
    dispatchSettled({ outcome: 'none', email: 'student@ufl.edu' })
    expect(result.current.state).toBe('failed')

    signIn(rerender)
    act(() => {
      vi.advanceTimersByTime(60_000)
    })
    expect(result.current.state).toBe('failed')
    expect(result.current.failureMessage).toBe(claimNoneMessage('student@ufl.edu'))
  })
})

describe('WI-3 — the timer is the last resort (condition 8)', () => {
  it('a settlement before 30 s cancels it', () => {
    vi.useFakeTimers()
    sessionStorage.setItem(SESSION_KEY, 'tok-abc')
    const { result, rerender } = renderHook(() => useInvitationLanding())
    signIn(rerender)
    act(() => {
      vi.advanceTimersByTime(5_000)
    })
    dispatchSettled({ outcome: 'error', code: 'functions/unauthenticated' })
    act(() => {
      vi.advanceTimersByTime(60_000)
    })
    expect(result.current.failureMessage).toBe(claimErrorMessage('functions/unauthenticated'))
  })

  it('rows arriving after the timer fired still win (the claim worked)', () => {
    vi.useFakeTimers()
    sessionStorage.setItem(SESSION_KEY, 'tok-abc')
    const { result, rerender } = renderHook(() => useInvitationLanding())
    signIn(rerender)
    act(() => {
      vi.advanceTimersByTime(30_000)
    })
    expect(result.current.state).toBe('failed')
    dispatchModelsChanged([{ appId: 'spertforecaster', modelId: 'p1', modelName: 'Late' }])
    expect(result.current.state).toBe('claimed')
    expect(result.current.failureMessage).toBeNull()
  })

  it('a settlement arriving after the timer fired is ignored (the key is consumed)', () => {
    vi.useFakeTimers()
    sessionStorage.setItem(SESSION_KEY, 'tok-abc')
    const { result, rerender } = renderHook(() => useInvitationLanding())
    signIn(rerender)
    act(() => {
      vi.advanceTimersByTime(30_000)
    })
    dispatchSettled({ outcome: 'none', email: 'student@ufl.edu' })
    expect(result.current.failureMessage).toBe(CLAIM_TIMEOUT_MESSAGE)
  })

  it('dismiss from failed clears the failure', () => {
    sessionStorage.setItem(SESSION_KEY, 'tok-abc')
    const { result, rerender } = renderHook(() => useInvitationLanding())
    signIn(rerender)
    dispatchSettled({ outcome: 'none', email: null })
    act(() => {
      result.current.dismiss()
    })
    expect(result.current.state).toBe('idle')
    expect(result.current.failureMessage).toBeNull()
  })
})

describe('v0.54.5 — R9: any row for this app is claimed, and a blank name shows as Untitled', () => {
  it("modelName '' → claimed with [\"Untitled\"], and the key is consumed", () => {
    sessionStorage.setItem(SESSION_KEY, 'tok-abc')
    const { result, rerender } = renderHook(() => useInvitationLanding())
    signIn(rerender)
    dispatchModelsChanged([{ appId: 'spertforecaster', modelId: 'p1', modelName: '' }])
    expect(result.current.state).toBe('claimed')
    expect(result.current.claimedNames).toEqual(['Untitled'])
    expect(sessionStorage.getItem(SESSION_KEY)).toBeNull()
  })

  it('a whitespace-only modelName → "Untitled"', () => {
    const { result } = renderHook(() => useInvitationLanding())
    dispatchModelsChanged([{ appId: 'spertforecaster', modelId: 'p1', modelName: '   ' }])
    expect(result.current.claimedNames).toEqual(['Untitled'])
  })

  it('a mix → ["Untitled", "Real"], in claim order', () => {
    const { result } = renderHook(() => useInvitationLanding())
    dispatchModelsChanged([
      { appId: 'spertforecaster', modelId: 'p1', modelName: ' ' },
      { appId: 'spertforecaster', modelId: 'p2', modelName: 'Real' },
    ])
    expect(result.current.claimedNames).toEqual(['Untitled', 'Real'])
  })

  it('an all-nameless answer no longer sits in claiming until the timer reports a failure', () => {
    vi.useFakeTimers()
    sessionStorage.setItem(SESSION_KEY, 'tok-abc')
    const { result, rerender } = renderHook(() => useInvitationLanding())
    signIn(rerender)
    expect(result.current.state).toBe('claiming')
    dispatchModelsChanged([
      { appId: 'spertforecaster', modelId: 'p1', modelName: '' },
      { appId: 'spertforecaster', modelId: 'p2', modelName: '' },
    ])
    act(() => {
      vi.advanceTimersByTime(60_000)
    })
    expect(result.current.state).toBe('claimed')
    expect(result.current.failureMessage).toBeNull()
    expect(result.current.claimedNames).toEqual(['Untitled', 'Untitled'])
  })
})
