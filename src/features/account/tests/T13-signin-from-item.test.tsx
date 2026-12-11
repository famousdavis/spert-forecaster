// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// T13 (ACCOUNT-CONTRACT §6.2, I12; Step 1 §6 as revised by Step 1b §4, L-13; GO-STEP2 F4, L2-04). Becoming signed in
// while inside a browser project: a LATE settle (no hint) with a focused milestone-rename draft, and one with a
// focused percentile draft. The last edit is in this browser's store; no write reaches `spertforecaster_projects` or
// `spertforecaster_settings` (the driver's every write is a spy; the profile write is expected and faked); no refusal
// is shown; the app is on the Projects tab; the Connect AI pairing has ended. And a crosslink delivered while a
// session restores is not ingested (F4). The real AuthProvider, StorageProvider, sync hook, stores, router, the real
// MilestoneList and SettingsTab; Firebase is faked. Synthetic data only.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act, cleanup, fireEvent, renderHook, screen } from '@testing-library/react'

const H = vi.hoisted(() => ({
  listener: null as null | ((u: unknown) => unknown),
  auth: { currentUser: null as null | { uid: string } },
  signOut: vi.fn(),
  popup: vi.fn(),
  writes: [] as string[],
}))

vi.mock('firebase/auth', () => ({
  onAuthStateChanged: (_a: unknown, cb: (u: unknown) => unknown) => {
    H.listener = cb
    return () => { H.listener = null }
  },
  signOut: () => H.signOut(),
}))
vi.mock('@/shared/firebase/config', () => ({ auth: H.auth, db: null, isFirebaseAvailable: true, replaceFirestore: async () => {} }))
vi.mock('@/shared/firebase/auth', () => ({ signInWithGoogle: () => H.popup(), signInWithMicrosoft: () => H.popup() }))
vi.mock('@/shared/firebase/claimPendingInvitations', () => ({ claimPendingInvitationsAndNotify: vi.fn() }))
vi.mock('@/shared/firebase/profileWrites', () => ({ writeUserProfile: vi.fn(async () => {}) }))
vi.mock('@/features/auth/lib/tos', async (orig) => ({
  ...(await orig<object>()),
  readTosAcceptance: async () => 'current',
  writeToSAcceptanceOrThrow: async () => {},
}))
vi.mock('@/features/account/hooks/useAccountSettingsRead', () => ({ useAccountSettingsRead: () => {} }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn() }), usePathname: () => '/' }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() } }))
vi.mock('@/features/settings/components/ExportProjectsSection', () => ({ ExportProjectsSection: () => null }))
vi.mock('@/shared/hooks/useTheme', () => ({ useTheme: () => ({ theme: 'light', effectiveTheme: 'light', setTheme: vi.fn() }) }))
vi.mock('@/shared/firebase/firestore-driver', async (orig) => {
  const write = (name: string) => vi.fn(async () => { H.writes.push(name) })
  return {
    ...(await orig<object>()),
    loadProjects: async () => new Map(),
    subscribeToUserProjects: () => () => {},
    saveProject: write('saveProject'), saveProjectImmediate: write('saveProjectImmediate'),
    saveProjectUpdateImmediate: write('saveProjectUpdateImmediate'), deleteProject: write('deleteProject'),
    saveSettings: write('saveSettings'), saveProjectPrefs: write('saveProjectPrefs'), saveProjectOrder: write('saveProjectOrder'),
  }
})

import { toast } from 'sonner'
import { StorageProvider } from '@/shared/providers/StorageProvider'
import { useProjectStore } from '@/shared/state/project-store'
import { syncBus } from '@/shared/firebase/sync-bus'
import { MilestoneList } from '@/features/forecast/components/MilestoneList'
import { SettingsTab } from '@/features/settings/components/SettingsTab'
import { useImportState } from '@/features/projects/hooks/useImportState'
import { useCrosslinkReceiver } from '@/features/projects/hooks/useCrosslinkReceiver'
import { ALLOWED_SENDER_ORIGINS } from '@/features/projects/lib/crosslinkProtocol'
import { TOS_VERSION } from '@/features/auth/lib/tos'
import { resetPersistTargetForTests } from '../lib/persistTarget'
import { reset as resetRegistry } from '../lib/writeRegistry'
import { setGoHome } from '../lib/navigation'
import { resetSessionForTests } from '../lib/session-store'
import { ctx, makePage, storedProjectIds, user } from './sessionHarness'
import type { Milestone } from '@/shared/types'
import { fakeSignOut } from './acctFake'

const A = user('uid-A')
const page = makePage(() => H.listener)
const goHome = vi.fn()
const T = '2026-01-01T00:00:00.000Z'
const MILESTONE: Milestone = { id: 'm-1', name: 'MVP Release', backlogSize: 10, color: '#10b981', createdAt: T, updatedAt: T } as Milestone
const seed = () => localStorage.setItem('spert-data', JSON.stringify({
  state: { projects: [{ id: 'own', name: 'Own work', unitOfMeasure: 'pts', createdAt: T, updatedAt: T, milestones: [MILESTONE] }], sprints: [], _originRef: 'o-1', _changeLog: [], cloudAccountId: '' },
  version: 0,
}))
const stored = <T,>(key: string) => JSON.parse(localStorage.getItem(key) ?? 'null') as T

const NONE: Milestone[] = []
/** The Forecast tab's milestone list, wired to the store as `Milestones.tsx` wires it. */
function OwnMilestones() {
  const milestones = useProjectStore((s) => s.projects.find((p) => p.id === 'own')?.milestones ?? NONE)
  const update = useProjectStore((s) => s.updateMilestone)
  return <MilestoneList milestones={milestones} unitOfMeasure="pts" onEdit={() => {}} onDelete={() => {}} onRename={(id, name) => update('own', id, { name })} />
}

let teardowns = 0
let offBus: () => void = () => {}
beforeEach(() => {
  H.signOut.mockReset().mockImplementation(fakeSignOut(() => H.listener))
  localStorage.clear()
  sessionStorage.clear()
  resetPersistTargetForTests()
  resetRegistry()
  H.writes = []
  H.auth.currentUser = A
  goHome.mockClear()
  setGoHome(goHome)
  teardowns = 0
  offBus = syncBus.subscribe((e) => { if (e.type === 'ai:session-teardown') teardowns++ })
  vi.mocked(toast.error).mockClear()
  vi.mocked(toast.warning).mockClear()
  localStorage.setItem('spert_tos_accepted_version', TOS_VERSION)
  seed()
  vi.spyOn(console, 'info').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  offBus()
  cleanup()
  vi.restoreAllMocks()
  setGoHome(null)
})

/** The settled state T13 asks for, after the late settle. */
function expectSettledFromItem() {
  expect(ctx.current!.status).toBe('signedIn')
  expect(H.writes).toEqual([]) // no write to spertforecaster_projects or spertforecaster_settings
  expect([vi.mocked(toast.error).mock.calls.length, vi.mocked(toast.warning).mock.calls.length]).toEqual([0, 0])
  expect(document.body.textContent ?? '').not.toMatch(/refused|no longer have access/i)
  expect([goHome.mock.calls.length, teardowns]).toEqual([1, 1]) // the Projects tab; no live Connect AI session
  expect([useProjectStore.getState().projects.map((p) => p.id), storedProjectIds()]).toEqual([[], ['own']])
}

describe('T13: a late settle (no hint) while a browser project\'s field holds a draft', () => {
  it('a focused milestone-rename draft: its last edit is in spert-data, nothing reaches the account, the Projects tab, no pairing', async () => {
    await page.load(false, <StorageProvider><OwnMilestones /></StorageProvider>)
    fireEvent.click(screen.getByRole('button', { name: 'MVP Release' }))
    const input = screen.getByRole('textbox', { name: 'Rename MVP Release' })
    fireEvent.change(input, { target: { value: 'Beta Release' } })
    input.focus()
    await page.report(A)
    const own = stored<{ state: { projects: { milestones: { name: string }[] }[] } }>('spert-data').state.projects[0]!
    expect(own.milestones.map((m) => m.name)).toEqual(['Beta Release'])
    expectSettledFromItem()
  })

  it('a focused percentile draft: its last edit is in spert-settings, nothing reaches the account, the Projects tab, no pairing', async () => {
    await page.load(false, <StorageProvider><SettingsTab /></StorageProvider>)
    const input = screen.getByLabelText(/Default custom percentile 1/i)
    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: '93' } })
    input.focus()
    await page.report(A)
    expect(stored<{ state: { defaultCustomPercentile: number } }>('spert-settings').state.defaultCustomPercentile).toBe(93)
    expectSettledFromItem()
  })
})

describe('F4 (L2-04): a crosslink delivered while a session restores is not ingested', () => {
  it('restoring: an offer from the opener is held, not ingested, across the receiver\'s ticks; nothing reaches the store or spert-data', async () => {
    // A valid Forecaster export (made by the store itself), so only readiness can hold it back.
    act(() => { useProjectStore.setState({ projects: [{ id: 'in-1', name: 'Incoming', unitOfMeasure: 'pts', createdAt: T, updatedAt: T }], sprints: [] } as never) })
    const exported = JSON.stringify(useProjectStore.getState().exportData())
    act(() => { useProjectStore.setState({ projects: [], sprints: [] } as never) })
    localStorage.setItem('spert_acct:hint', '1')
    resetSessionForTests('restoring')
    const before = localStorage.getItem('spert-data')
    const opener = { postMessage: vi.fn() }
    Object.defineProperty(window, 'opener', { value: opener, writable: true, configurable: true })
    const ingested: string[] = []
    try {
      renderHook(() => {
        const s = useImportState()
        const watched = { ...s, ingestPayload: (text: string, t: 'file' | 'crosslink') => { ingested.push(t); return s.ingestPayload(text, t) } }
        useCrosslinkReceiver(watched, { crosslink: 'storymap', xid: 'x-1' })
        return s
      })
      window.dispatchEvent(new MessageEvent('message', {
        origin: ALLOWED_SENDER_ORIGINS[0],
        source: window.opener as Window,
        data: { opcode: 'crosslink-offer', protocol: 1, exchangeId: 'x-1', exportText: exported, senderDeadlineAt: Date.now() + 30_000 },
      }))
      await act(async () => { await new Promise((r) => setTimeout(r, 700)) }) // several 250 ms ticks
      expect([ingested, useProjectStore.getState().projects.map((p) => p.id), localStorage.getItem('spert-data') === before]).toEqual([[], [], true])
      expect(opener.postMessage.mock.calls.filter(([m]) => (m as { opcode: string }).opcode !== 'crosslink-open')).toEqual([])
    } finally {
      Object.defineProperty(window, 'opener', { value: null, writable: true, configurable: true })
    }
  })
})
