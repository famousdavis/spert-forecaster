// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import type { User } from 'firebase/auth'
import type { ClaimPendingInvitationsResult } from './types'

const H = vi.hoisted(() => ({
  flag: true,
  functions: {} as object | null,
  call: vi.fn(),
}))

vi.mock('@/lib/feature-flags', () => ({
  get INVITATIONS_ENABLED() {
    return H.flag
  },
}))
vi.mock('./config', () => ({
  get functionsInstance() {
    return H.functions
  },
}))
vi.mock('./callables', () => ({ callClaimPendingInvitations: H.call }))

import { claimPendingInvitationsAndNotify, CLAIM_DOWNGRADED_CODE } from './claimPendingInvitations'
import { INVITE_CLAIM_SETTLED_EVENT } from './types'

/**
 * A Microsoft work or school sign-in as Firebase reports it: `emailVerified: false` (measured 10 of 10 on 2026-09-12,
 * MyScrumBudget WI-2). Only the fields the module reads are real; the cast stands in for the rest of `User`.
 */
function msUser(email: string | null = 'student@ufl.edu'): User {
  return { uid: 'u1', email, emailVerified: false } as unknown as User
}

/** Rows as the callable returns them (`ClaimPendingInvitationsResult`, src/shared/firebase/types.ts). */
const ROWS: ClaimPendingInvitationsResult['claimed'] = [
  { appId: 'spertforecaster', modelId: 'p1', modelName: 'Atlas' },
  { appId: 'spertstorymap', modelId: 'm1', modelName: 'Their Product' },
]

const flush = () => new Promise<void>((r) => setTimeout(r, 0))

let events: { type: string; detail: unknown }[]
const record = (e: Event) => events.push({ type: e.type, detail: (e as CustomEvent).detail })

beforeEach(() => {
  H.flag = true
  H.functions = {}
  H.call.mockReset()
  events = []
  window.addEventListener('spert:models-changed', record)
  window.addEventListener(INVITE_CLAIM_SETTLED_EVENT, record)
})

afterEach(() => {
  window.removeEventListener('spert:models-changed', record)
  window.removeEventListener(INVITE_CLAIM_SETTLED_EVENT, record)
  vi.restoreAllMocks()
})

describe('the guards: the emailVerified line is gone, and only that line (condition 1)', () => {
  it('calls the callable for a sign-in with emailVerified false', async () => {
    H.call.mockResolvedValue({ claimed: [] })
    claimPendingInvitationsAndNotify(msUser())
    await flush()
    expect(H.call).toHaveBeenCalledTimes(1)
  })

  it('the kill switch still returns early: no call, no event', async () => {
    H.flag = false
    claimPendingInvitationsAndNotify(msUser())
    await flush()
    expect(H.call).not.toHaveBeenCalled()
    expect(events).toEqual([])
  })

  it('an uninitialised Functions instance still returns early: no call, no event', async () => {
    H.functions = null
    claimPendingInvitationsAndNotify(msUser())
    await flush()
    expect(H.call).not.toHaveBeenCalled()
    expect(events).toEqual([])
  })
})

describe('exactly one event per answer (conditions 2 and 3)', () => {
  it('rows: spert:models-changed with the server\'s whole claimed[], unfiltered, and no settled event', async () => {
    H.call.mockResolvedValue({ claimed: ROWS })
    claimPendingInvitationsAndNotify(msUser())
    await flush()
    expect(events).toEqual([{ type: 'spert:models-changed', detail: { claimed: ROWS } }])
  })

  it('no rows: the settled none, with the address, and never spert:models-changed', async () => {
    H.call.mockResolvedValue({ claimed: [] })
    claimPendingInvitationsAndNotify(msUser('student@ufl.edu'))
    await flush()
    expect(events).toEqual([
      { type: INVITE_CLAIM_SETTLED_EVENT, detail: { outcome: 'none', email: 'student@ufl.edu' } },
    ])
  })

  it('no rows and no email: the settled none carries null', async () => {
    H.call.mockResolvedValue({ claimed: [] })
    claimPendingInvitationsAndNotify(msUser(null))
    await flush()
    expect(events).toEqual([{ type: INVITE_CLAIM_SETTLED_EVENT, detail: { outcome: 'none', email: null } }])
  })

  it('a rejection: the settled error with its code, exactly once, and not the server\'s message', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    H.call.mockRejectedValue(Object.assign(new Error('Server says something'), { code: 'functions/internal' }))
    claimPendingInvitationsAndNotify(msUser())
    await flush()
    expect(events).toEqual([
      { type: INVITE_CLAIM_SETTLED_EVENT, detail: { outcome: 'error', code: 'functions/internal' } },
    ])
  })

  it('a rejection with no code settles as unknown', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    H.call.mockRejectedValue(new TypeError('Failed to fetch'))
    claimPendingInvitationsAndNotify(msUser())
    await flush()
    expect(events).toEqual([{ type: INVITE_CLAIM_SETTLED_EVENT, detail: { outcome: 'error', code: 'unknown' } }])
  })
})

describe('the debug downgrade is exactly one code wide (condition 4)', () => {
  it('functions/failed-precondition is logged at debug, not error', async () => {
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {})
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    H.call.mockRejectedValue({ code: CLAIM_DOWNGRADED_CODE })
    claimPendingInvitationsAndNotify(msUser())
    await flush()
    expect(CLAIM_DOWNGRADED_CODE).toBe('functions/failed-precondition')
    expect(debug).toHaveBeenCalledWith('claimPendingInvitations refused:', 'functions/failed-precondition')
    expect(error).not.toHaveBeenCalled()
  })

  it.each(['functions/unauthenticated', 'functions/internal', 'unknown'])(
    'positive control: %s is logged at error',
    async (code) => {
      const debug = vi.spyOn(console, 'debug').mockImplementation(() => {})
      const error = vi.spyOn(console, 'error').mockImplementation(() => {})
      H.call.mockRejectedValue(code === 'unknown' ? new Error('x') : { code })
      claimPendingInvitationsAndNotify(msUser())
      await flush()
      expect(error).toHaveBeenCalledWith('claimPendingInvitations failed:', code)
      expect(debug).not.toHaveBeenCalled()
    }
  )
})
