// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// FX11 M21 (ACCOUNT-CONTRACT §9.1, -06): the Terms check's read of `users/{uid}` stores the acceptance in this browser
// only while the session that asked is still the current one. A read that answers after that session ended (a
// sign-out, a change of person) stores nothing, so the next person here is still asked for the Terms.
import { describe, it, expect, beforeEach, vi } from 'vitest'
import type { User } from 'firebase/auth'

const read = vi.hoisted(() => ({ answer: null as null | ((v: 'current' | 'not-current' | 'unreadable') => void) }))
vi.mock('@/features/auth/lib/tos', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/auth/lib/tos')>()),
  readTosAcceptance: () => new Promise((resolve) => { read.answer = resolve }),
}))

import { TOS_LS_KEY, TOS_VERSION } from '@/features/auth/lib/tos'
import { termsCheck } from '../lib/authSteps'
import { endSession, sessionGeneration } from '../lib/sessionEnd'

const alice = { uid: 'uid-alice', providerData: [] } as unknown as User

async function checkWhile(endsFirst: boolean) {
  const gen = sessionGeneration()
  const pass = termsCheck(alice, false, gen)
  await vi.waitFor(() => expect(read.answer).not.toBeNull())
  if (endsFirst) endSession()
  read.answer!('current')
  return pass
}

beforeEach(() => {
  localStorage.clear()
  read.answer = null
})

describe('the Terms read and the session that asked (M21)', () => {
  it('control: answered within its session, the current acceptance is stored', async () => {
    expect(await checkWhile(false)).toBe('read')
    expect(localStorage.getItem(TOS_LS_KEY)).toBe(TOS_VERSION)
  })

  it('answered after its session ended: nothing is stored', async () => {
    expect(await checkWhile(true)).toBe('read')
    expect(localStorage.getItem(TOS_LS_KEY)).toBeNull()
  })
})
