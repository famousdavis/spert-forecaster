// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// T5 (ACCOUNT-CONTRACT §7.2, D10/R5, FC's tightening): when the upload offer opens by itself, and when "touched while
// signed out" is forgotten; two people in one page.
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { useEffect } from 'react'
import { act, cleanup, render, waitFor } from '@testing-library/react'

vi.mock('firebase/firestore', async () => (await import('./acctFake')).firestoreMock())
vi.mock('@/shared/firebase/config', async () => (await import('./acctFake')).configMock())
// The shared `signOut` fake (FX1); these cases pass `signOut: false`, so it is never called.
vi.mock('firebase/auth', async () => ({ signOut: (await import('./acctFake')).fakeSignOut(() => null) }))
const auth = vi.hoisted(() => ({
  value: { user: null as null | { uid: string; email: string }, status: 'signedOut', interactiveSignIns: 0, settledByRestoreWithHint: false },
}))
vi.mock('@/shared/providers/AuthProvider', () => ({ useAuth: () => auth.value }))

import { fake, project, seedBrowser } from './acctFake'
import { useUploadOffer } from '../hooks/useUploadOffer'
import { publishAccountRows } from '../lib/accountRows'
import { resetSessionForTests } from '../lib/session-store'
import { markTouched, touchedIds } from '../lib/touched'
import { runSharedSteps } from '../lib/sessionSteps'
import { setPersistTarget } from '../lib/persistTarget'
import { INVITE_TOKEN_KEY, noteInviteTokenAtSettle } from '../lib/inviteToken'
import { useCandidatesStore } from '../lib/candidates'

const seenRef: { current: ReturnType<typeof useUploadOffer> | null } = { current: null }
function Probe() {
  const offer = useUploadOffer()
  useEffect(() => { seenRef.current = offer })
  return null
}

let interactive = 0
async function settle(uid: string, how: 'interactive' | 'restore-with-hint' | 'restore') {
  if (how === 'interactive') interactive++
  resetSessionForTests('signedIn', uid)
  auth.value = { user: { uid, email: `${uid}@example.com` }, status: 'signedIn', interactiveSignIns: interactive, settledByRestoreWithHint: how === 'restore-with-hint' }
  const r = render(<Probe />)
  await act(async () => { publishAccountRows(uid, new Map(), 'load', new Set()) })
  await waitFor(() => expect(useCandidatesStore.getState().summary).not.toBeNull())
  return r
}
async function signOut(uid: string) {
  await runSharedSteps({ uid, removeHint: true, byChoice: true, signOut: false })
  resetSessionForTests('signedOut', null)
  auth.value = { user: null, status: 'signedOut', interactiveSignIns: interactive, settledByRestoreWithHint: false }
  cleanup()
}
const open = () => seenRef.current?.offer

beforeEach(() => {
  interactive = 0
  cleanup()
  localStorage.clear()
  sessionStorage.clear()
  fake.reset()
  setPersistTarget('account')
  seedBrowser([project('p-mine', 'Mine'), project('p-left', 'Left by someone')])
  localStorage.setItem('spert_acct:boot', '1')
  useCandidatesStore.setState({ summary: null })
})

describe('after an interactive sign-in (§7.2)', () => {
  it('opens for a project touched here while signed out; the touched set is forgotten at the settle', async () => {
    markTouched('p-mine')
    await settle('uid-a', 'interactive')
    await waitFor(() => expect(open()).toMatchObject({ open: true, d10: false }))
    expect(touchedIds().size).toBe(0)
  })

  it('never for leftovers: other people\'s projects only reach the line and "Review…"', async () => {
    await settle('uid-a', 'interactive')
    expect(useCandidatesStore.getState().summary?.counted).toBe(2)
    expect(open()?.open).toBe(false)
  })

  it('a restore (not interactive) never opens it for touched projects', async () => {
    markTouched('p-mine')
    await settle('uid-a', 'restore')
    expect(open()?.open).toBe(false)
  })

  it('held unsent changes for this account open it', async () => {
    localStorage.setItem('spert_acct:unsent:uid-a:h1', JSON.stringify({
      sourceId: 'a-1', name: 'Held', shared: false, heldAt: 1, project: project('a-1', 'Held'), sprints: [],
    }))
    await settle('uid-a', 'interactive')
    await waitFor(() => expect(open()).toMatchObject({ open: true, d10: false }))
  })

  it('kept legacy rows only (FX11 X-L18, C-12): listed and counted, but never open it by themselves', async () => {
    seedBrowser([])
    localStorage.setItem('spert_acct:legacy:uid-a:1', JSON.stringify({
      origin: 'boot', at: 1,
      raw: JSON.stringify({ state: { projects: [project('l-1', 'Saved while signed in')], sprints: [], _originRef: 'o', _changeLog: [], cloudAccountId: '' }, version: 0 }),
    }))
    await settle('uid-a', 'interactive')
    await act(async () => {})
    expect(seenRef.current?.candidates.map((c) => [c.src, c.counted])).toEqual([['legacy', true]])
    expect(open()?.open).toBe(false)
  })

  it('two people, one page: the first person\'s edits never open the offer for the second', async () => {
    markTouched('p-mine')
    await settle('uid-a', 'interactive')
    await signOut('uid-a')
    markTouched('p-mine') // touched again by A, signed out...
    await runSharedSteps({ uid: null, removeHint: false, byChoice: false, signOut: false }) // ...then any sign-out forgets
    expect(touchedIds().size).toBe(0)
    await settle('uid-b', 'interactive')
    expect(open()?.open).toBe(false)
  })
})

describe('D10: the first visit after the release, once (R5)', () => {
  it('opens once for an account restored with the boot hint after local-signed-in; oldMode is consumed', async () => {
    localStorage.setItem('spert_acct:oldMode', 'local-signed-in')
    await settle('uid-a', 'restore-with-hint')
    await waitFor(() => expect(open()).toMatchObject({ open: true, d10: true }))
    expect(localStorage.getItem('spert_acct:oldMode')).toBeNull()
    await signOut('uid-a')
    await settle('uid-a', 'restore-with-hint')
    expect(open()?.open).toBe(false)
  })

  it('FC\'s tightening: a restore without the hint consumes it and does not open', async () => {
    localStorage.setItem('spert_acct:oldMode', 'local-signed-in')
    await settle('uid-a', 'restore')
    expect(open()?.open).toBe(false)
    expect(localStorage.getItem('spert_acct:oldMode')).toBeNull()
  })

  it('an invitation token defers it: neither opened nor consumed', async () => {
    localStorage.setItem('spert_acct:oldMode', 'local-signed-in')
    sessionStorage.setItem(INVITE_TOKEN_KEY, 'tok')
    noteInviteTokenAtSettle()
    await settle('uid-a', 'restore-with-hint')
    expect(open()?.open).toBe(false)
    expect(localStorage.getItem('spert_acct:oldMode')).toBe('local-signed-in')
  })
})
