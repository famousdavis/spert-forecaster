// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// T6b (ACCOUNT-CONTRACT §6.3 `spert/setup-failed`; Step 1 §6; Rev-ACCT-FC-L-20): an acceptance record that cannot be
// written tells the person, keeps them signed in, keeps the pending write, and is tried again at the next settle. The
// dialog's line is in `ui.dialog.test.tsx`; this file holds the session's half. Firebase is faked. Synthetic data.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act, cleanup } from '@testing-library/react'

const H = vi.hoisted(() => ({
  listener: null as null | ((u: unknown) => unknown),
  signOut: vi.fn(),
  write: vi.fn(async () => {}),
  popup: vi.fn(),
}))

vi.mock('firebase/auth', () => ({
  onAuthStateChanged: (_a: unknown, cb: (u: unknown) => unknown) => {
    H.listener = cb
    return () => { H.listener = null }
  },
  signOut: () => H.signOut(),
}))
vi.mock('@/shared/firebase/config', () => ({ auth: {}, db: null, isFirebaseAvailable: true, replaceFirestore: async () => {} }))
vi.mock('@/shared/firebase/auth', () => ({ signInWithGoogle: () => H.popup(), signInWithMicrosoft: () => H.popup() }))
vi.mock('@/shared/firebase/claimPendingInvitations', () => ({ claimPendingInvitationsAndNotify: vi.fn() }))
vi.mock('@/shared/firebase/profileWrites', () => ({ writeUserProfile: vi.fn(async () => {}) }))
vi.mock('@/features/auth/lib/tos', async (orig) => ({
  ...(await orig<object>()),
  readTosAcceptance: async () => 'not-current',
  writeToSAcceptanceOrThrow: () => H.write(),
}))

import { TOS_VERSION } from '@/features/auth/lib/tos'
import { resetPersistTargetForTests } from '../lib/persistTarget'
import { reset as resetRegistry } from '../lib/writeRegistry'
import { setGoHome } from '../lib/navigation'
import { ctx, envelope, makePage, settle, user } from './sessionHarness'
import { fakeSignOut } from './acctFake'

const A = user('uid-A')
const page = makePage(() => H.listener)
const refused = () => Promise.reject(Object.assign(new Error('unavailable'), { code: 'unavailable' }))

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  resetPersistTargetForTests()
  resetRegistry()
  localStorage.setItem('spert-data', envelope(['own']))
  H.signOut.mockReset().mockImplementation(fakeSignOut(() => H.listener))
  H.write.mockReset()
  H.popup.mockReset().mockImplementation(async () => { await H.listener!(A); return A })
  setGoHome(vi.fn())
  vi.spyOn(console, 'info').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  setGoHome(null)
})

describe('T6b: spert/setup-failed', () => {
  it('a failed acceptance write: told, still signed in, the pending write kept; the next settle writes it again and clears it', async () => {
    localStorage.setItem('spert_tos_accepted_version', TOS_VERSION) // the Terms gate stored it before the popup
    H.write.mockImplementationOnce(refused)
    await page.load(false)
    await act(async () => { await ctx.current!.signIn('google') })
    await settle()
    expect([ctx.current!.status, ctx.current!.setupFailed, H.signOut.mock.calls.length]).toEqual(['signedIn', true, 0])
    expect(JSON.parse(localStorage.getItem('spert_acct:tosPending')!)).toEqual({ uid: 'uid-A', version: TOS_VERSION })

    // The next load restores with the hint; the record still reads "not current", but the pending write is this
    // person's, so the Terms do not sign them out (K6), and the write is tried again.
    localStorage.removeItem('spert_tos_accepted_version')
    H.write.mockResolvedValueOnce(undefined)
    await page.load(true)
    await page.report(A)
    expect([ctx.current!.status, ctx.current!.notice, H.write.mock.calls.length, localStorage.getItem('spert_acct:tosPending')])
      .toEqual(['signedIn', null, 2, null])
  })
})
