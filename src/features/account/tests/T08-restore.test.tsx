// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// T8 (I10; ACCOUNT-CONTRACT §9.1, §6.2; Step 1 §6 as revised by Step 1b §4, L-12; GO-STEP2 F8, L2-09; C1). With the
// hint, no project of this browser's is ever in the project STORE before the session settles, with an asynchronous
// Terms check (asserted on the store and on `spert-data`, not on what renders). A restore ended by "Continue without
// signing in" never settles, with a fake that rejects a read in flight a few ms after `terminate()` (as measured),
// never at once. With no hint, a late settle runs §6.2's steps. The Terms record is read by the real `tos.ts` through a
// fake Firestore; Firebase Auth is faked. Synthetic data only.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import { useState, type ReactNode } from 'react'
import type { User } from 'firebase/auth'

const H = vi.hoisted(() => {
  const inFlight = new Set<(e: unknown) => void>()
  return {
    listener: null as null | ((u: unknown) => unknown),
    signOut: vi.fn(),
    inFlight,
    /** How the next Terms read answers: a delayed value, or held until `terminate()` rejects it. */
    readMode: { kind: 'delay' as 'delay' | 'hold', ms: 20, version: '' },
    replace: vi.fn(async () => {
      // terminate(): reads in flight are rejected `aborted` a few ms LATER, as measured (never at once: C1).
      const pending = [...inFlight]
      inFlight.clear()
      setTimeout(() => pending.forEach((reject) => reject(Object.assign(new Error('aborted'), { code: 'aborted' }))), 5)
    }),
  }
})

vi.mock('firebase/auth', () => ({
  onAuthStateChanged: (_a: unknown, cb: (u: unknown) => unknown) => {
    H.listener = cb
    return () => { H.listener = null }
  },
  signOut: () => H.signOut(),
}))
vi.mock('firebase/firestore', () => ({
  doc: (_db: unknown, col: string, id: string) => ({ path: `${col}/${id}` }),
  getDoc: () => new Promise((resolve, reject) => {
    if (H.readMode.kind === 'hold') {
      H.inFlight.add(reject)
      return
    }
    setTimeout(() => resolve({ exists: () => true, data: () => ({ tosVersion: H.readMode.version }) }), H.readMode.ms)
  }),
  setDoc: vi.fn(async () => {}),
  serverTimestamp: () => 'ts',
}))
vi.mock('@/shared/firebase/config', () => ({ auth: {}, db: { fake: true }, isFirebaseAvailable: true, replaceFirestore: () => H.replace() }))
vi.mock('@/shared/firebase/auth', () => ({ signInWithGoogle: vi.fn(), signInWithMicrosoft: vi.fn() }))
vi.mock('@/shared/firebase/claimPendingInvitations', () => ({ claimPendingInvitationsAndNotify: vi.fn() }))
vi.mock('@/shared/firebase/profileWrites', () => ({ writeUserProfile: vi.fn(async () => {}) }))

import { useProjectStore } from '@/shared/state/project-store'
import { syncBus } from '@/shared/firebase/sync-bus'
import { TOS_VERSION } from '@/features/auth/lib/tos'
import { getPersistTarget, resetPersistTargetForTests } from '../lib/persistTarget'
import { reset as resetRegistry } from '../lib/writeRegistry'
import { setGoHome } from '../lib/navigation'
import { ctx, envelope, makePage, settle, storedProjectIds, user } from './sessionHarness'

const A = user('uid-A')
const page = makePage(() => H.listener)
const goHome = vi.fn()
const inStore = () => useProjectStore.getState().projects.map((p) => p.id)
const tick = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)) })

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  resetPersistTargetForTests()
  resetRegistry()
  H.inFlight.clear()
  H.readMode = { kind: 'delay', ms: 20, version: TOS_VERSION }
  H.replace.mockClear()
  H.signOut.mockReset().mockImplementation(async () => { setTimeout(() => { void H.listener?.(null) }, 0) })
  goHome.mockClear()
  setGoHome(goHome)
  vi.spyOn(console, 'info').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  setGoHome(null)
})

describe('T8 (a, b): with the hint, no browser project is in the store before the session settles (F8)', () => {
  it('a fresh page: the store hydrates empty, stays empty through an asynchronous Terms check, and the account settles over an untouched spert-data', async () => {
    vi.stubEnv('NEXT_PUBLIC_FIREBASE_API_KEY', 'k')
    vi.stubEnv('NEXT_PUBLIC_FIREBASE_PROJECT_ID', 'p')
    localStorage.setItem('spert_acct:boot', '1')
    localStorage.setItem('spert_acct:hint', '1')
    localStorage.setItem('spert-data', envelope(['own-1', 'own-2']))
    const before = localStorage.getItem('spert-data')
    vi.resetModules()
    // A new page: every module evaluated afresh, so the initial target is read from the hint as a page reads it.
    const ps = await import('@/shared/state/project-store')
    const ap = await import('@/shared/providers/AuthProvider')
    const ss = await import('../lib/session-store')
    const fresh = () => ps.useProjectStore.getState().projects.map((p) => p.id)
    await act(async () => { await ps.useProjectStore.persist.rehydrate() })
    expect([ss.useSessionStore.getState().status, fresh()]).toEqual(['restoring', []])

    const seen: { status?: string } = {}
    function FreshProbe() {
      seen.status = ap.useAuth().status
      return null
    }
    render(<ap.AuthProvider><FreshProbe /></ap.AuthProvider>)
    await settle()
    expect(fresh()).toEqual([])
    const handled = act(async () => { await H.listener!(A) })
    await tick(5) // the Terms read (20 ms) has not answered yet
    expect([seen.status, fresh()]).toEqual(['restoring', []])
    await handled
    await settle()
    expect([seen.status, fresh(), localStorage.getItem('spert-data') === before]).toEqual(['signedIn', [], true])
  })
})

describe('C1: a restore ended while its Terms read is in flight never settles', () => {
  it('"Continue without signing in": terminate() rejects the read a few ms later, and the late answer settles nothing', async () => {
    localStorage.setItem('spert-data', envelope(['own']))
    H.readMode = { kind: 'hold', ms: 0, version: '' }
    // Firebase's signOut is a round trip: the read's rejection (5 ms after terminate) lands while it is still out,
    // so the session is still Restoring when the late answer arrives and only the generation check stands between
    // it and a settle.
    H.signOut.mockImplementation(() => new Promise<void>((r) => setTimeout(() => { r(); void H.listener?.(null) }, 30)))
    await page.load(true)
    const handled = H.listener!(A) as Promise<void>
    await settle()
    expect(H.inFlight.size).toBe(1)
    const continued = act(async () => { await ctx.current!.continueWithoutSigningIn() })
    await tick(15) // past the rejection, which the real `tos.ts` reads as "unreadable" (O8: let through)
    expect(H.replace).toHaveBeenCalledTimes(1)
    await act(async () => { await handled })
    await continued
    await tick(60)
    await settle()
    expect([ctx.current!.status, ctx.current!.user, localStorage.getItem('spert_acct:hint'), getPersistTarget(), inStore()])
      .toEqual(['signedOut', null, null, 'browser', ['own']])
  })
})

/** A field whose draft commits to the project store on blur, as the app's inline editors do. */
function DraftField({ id }: { id: string }) {
  const [v, setV] = useState('Draft typed here')
  return <input aria-label="draft" value={v} onChange={(e) => setV(e.target.value)} onBlur={() => useProjectStore.getState().updateProject(id, { name: v })} />
}

describe('L-12: with no hint, a late settle runs §6.2\'s steps', () => {
  async function lateSettle(children: ReactNode) {
    localStorage.setItem('spert_tos_accepted_version', TOS_VERSION)
    localStorage.setItem('spert-data', envelope(['own']))
    await page.load(false, children)
    expect(inStore()).toEqual(['own'])
    screen.queryByLabelText('draft')?.focus()
    await page.report(A as User) // not interactive: auth answered late, with no hint at load
  }

  it('step 1: a focused draft is committed to THIS BROWSER\'s store first', async () => {
    await lateSettle(<DraftField id="own" />)
    expect(ctx.current!.status).toBe('signedIn')
    const stored = JSON.parse(localStorage.getItem('spert-data')!) as { state: { projects: { name: string }[] } }
    expect(stored.state.projects.map((p) => p.name)).toEqual(['Draft typed here'])
  })

  it('steps 2–4: the Connect AI pairing ends, the Projects tab, and the store holds none of this browser\'s projects', async () => {
    const events: string[] = []
    const off = syncBus.subscribe((e) => { events.push(e.type) })
    await lateSettle(null)
    off()
    expect([ctx.current!.status, events.includes('ai:session-teardown'), goHome.mock.calls.length, inStore(), storedProjectIds()])
      .toEqual(['signedIn', true, 1, [], ['own']])
  })

  it('control: a restore WITH the hint runs none of them (no trip to the Projects tab)', async () => {
    localStorage.setItem('spert_tos_accepted_version', TOS_VERSION)
    await page.load(true, <DraftField id="own" />)
    screen.getByLabelText('draft').focus()
    await page.report(A)
    expect([ctx.current!.status, goHome.mock.calls.length]).toEqual(['signedIn', 0])
  })
})


describe('C-16: a release-day restore of a v0.55.1 "local, signed in" session ends its Connect AI pairing', () => {
  async function restoreWith(oldMode: string) {
    localStorage.setItem('spert_tos_accepted_version', TOS_VERSION)
    localStorage.setItem('spert_acct:oldMode', oldMode)
    const events: string[] = []
    const off = syncBus.subscribe((e) => { events.push(e.type) })
    await page.load(true)
    await page.report(A)
    off()
    return events.filter((t) => t === 'ai:session-teardown').length
  }

  it('oldMode local-signed-in: the pairing ends at the first settle', async () => {
    expect([await restoreWith('local-signed-in'), ctx.current!.status]).toEqual([1, 'signedIn'])
  })

  it('control: a restore after any other old mode keeps it (no teardown)', async () => {
    expect([await restoreWith('cloud'), ctx.current!.status]).toEqual([0, 'signedIn'])
  })
})
