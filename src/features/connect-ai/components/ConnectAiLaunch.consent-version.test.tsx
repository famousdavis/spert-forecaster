// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// A Connect AI choice recorded before the consent window named the Terms of Service (`version: 1`, written out on
// purpose), read by this release. The real hook, launch provider, control and windows run on a fake Firestore.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const H = vi.hoisted(() => ({
  setDoc: vi.fn(async (..._args: unknown[]) => undefined),
  updateDoc: vi.fn(async (..._args: unknown[]) => undefined),
  deleteDoc: vi.fn(async (..._args: unknown[]) => undefined),
  /** The stored session's document on the server, or null when it is gone. */
  session: null as Record<string, unknown> | null,
  endOnServer: vi.fn(async (..._args: unknown[]) => ({ data: {} })),
}))

vi.mock('firebase/firestore', () => ({
  doc: (...path: unknown[]) => ({ path: path.slice(1).join('/') }),
  setDoc: H.setDoc,
  updateDoc: H.updateDoc,
  deleteDoc: H.deleteDoc,
  getDocFromServer: async () => ({ exists: () => H.session !== null, data: () => H.session ?? undefined }),
  onSnapshot: () => () => {},
  serverTimestamp: () => '__serverTimestamp__',
}))
vi.mock('firebase/functions', () => ({ httpsCallable: () => H.endOnServer }))
vi.mock('@/shared/firebase/config', () => ({
  db: { __fake: true }, functionsInstance: { __fake: true }, isFirebaseAvailable: true, auth: null,
}))
vi.mock('@/shared/firebase/callables', () => ({ callGeneratePairingCode: async () => ({ code: 'ABCD-1234' }) }))

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { useProjectStore } from '@/shared/state/project-store'
import { useSettingsStore } from '@/shared/state/settings-store'
import { useForecastResultsStore } from '@/shared/state/forecast-results-store'
import { SNAPSHOT_DEBOUNCE_MS } from '../constants'
import { ConnectAiPlaces } from './connect-ai.testkit'

const T = '2026-12-20T00:00:00.000Z'
const CREATED = { seconds: 1_800_000_000, nanoseconds: 123_000 }
const SESSION = 'anonymous_sessions/session-1'
const CONSENT = 'spert_forecaster_ai_consent'

const pathOf = (call: unknown[]) => (call[0] as { path: string }).path
const uploads = () => H.setDoc.mock.calls.filter((c) => pathOf(c).endsWith('/snapshot/current')).length
const sessionsCreated = () => H.setDoc.mock.calls.filter((c) => !pathOf(c).includes('/snapshot/')).length
const readModeWrites = () => H.updateDoc.mock.calls.map((c) => c[1] as Record<string, unknown>).filter((d) => 'consentRead' in d).map((d) => d.consentRead)
const copyDeletes = () => H.deleteDoc.mock.calls.filter((c) => pathOf(c) === `${SESSION}/snapshot/current`).length
const control = () => document.querySelector<HTMLButtonElement>('button.sf-tab')!
const consent = () => screen.queryByRole('dialog', { name: 'Connect an AI assistant' })
const panel = () => screen.queryByRole('dialog', { name: 'Connect AI' })
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
const press = async (el: HTMLElement) => { await act(async () => { fireEvent.click(el) }); await advance(10) }

/** Load the page in a browser that chose Read Mode under this consent version, with this session on the server. */
async function loadPage(version: number, session: Record<string, unknown> | null) {
  H.session = session
  localStorage.setItem('spert_forecaster_ai_session_id', 'session-1')
  localStorage.setItem('spert_forecaster_ai_session_created', JSON.stringify({ id: 'session-1', ...CREATED }))
  localStorage.setItem(CONSENT, JSON.stringify({ version, date: T, read: true }))
  render(<ConnectAiPlaces />)
  await advance(0)
  await advance(SNAPSHOT_DEBOUNCE_MS + 100)
}
const liveSession = () => ({
  createdAt: CREATED, consentRead: true, expiresAt: { toDate: () => new Date(Date.now() + 3_600_000) },
})

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  localStorage.clear()
  useProjectStore.setState({
    projects: [{
      id: 'p1', name: 'Test', unitOfMeasure: 'points', sprintCadenceWeeks: 2 as const,
      firstSprintStartDate: '2026-01-05', createdAt: T, updatedAt: T,
    }],
    sprints: [], viewingProjectId: 'p1', forecastInputs: {}, burnUpConfigs: {},
  })
  useSettingsStore.setState({ projectPrefs: {} })
  useForecastResultsStore.setState({ record: null, isSimulating: null, viewState: {} })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  localStorage.clear()
})

describe('a choice recorded under consent version 1', () => {
  it('with its session gone: the next press asks again, and starts nothing before the answer', async () => {
    await loadPage(1, null)
    await press(control())
    expect([consent() !== null, sessionsCreated(), uploads()]).toEqual([true, 0, 0])
    expect(within(consent()!).getByRole('link', { name: 'Terms of Service' })).toBeTruthy()

    await press(within(consent()!).getByRole('button', { name: 'Connect' }))
    expect([consent(), sessionsCreated()]).toEqual([null, 1])
    expect(JSON.parse(localStorage.getItem(CONSENT)!)).toMatchObject({ version: 2, read: true })
  })

  it('CONTROL — recorded under version 2, with its session gone: the next press starts without asking', async () => {
    await loadPage(2, null)
    await press(control())
    expect([consent(), sessionsCreated()]).toEqual([null, 1])
  })

  it('with a live session: the load keeps the session, turns Read Mode off and deletes the copy', async () => {
    await loadPage(1, liveSession())
    expect([control().textContent, readModeWrites(), copyDeletes(), uploads()]).toEqual(['AI', [false], 1, 0])
    expect(H.endOnServer).not.toHaveBeenCalled()
  })

  it('CONTROL — recorded under version 2, with a live session: Read Mode stays on', async () => {
    await loadPage(2, liveSession())
    expect([control().textContent, readModeWrites(), copyDeletes(), uploads() > 0]).toEqual(['AI', [], 0, true])
  })

  it.each([
    ['1: the panel shows Read Mode off', 1, false],
    ['2 (CONTROL): the panel shows Read Mode on', 2, true],
  ])('with a live session and a record of version %s', async (_name, version, shown) => {
    await loadPage(version, liveSession())
    await press(control())
    expect(within(panel()!).getByRole<HTMLInputElement>('checkbox').checked).toBe(shown)
  })
})

describe('Disconnect removes the recorded choice, whatever its version', () => {
  it.each([1, 2])('recorded under version %i: the next press asks, and starts nothing before the answer', async (version) => {
    await loadPage(version, liveSession())
    await press(control())
    await press(within(panel()!).getByRole('button', { name: 'Disconnect' }))
    await press(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Disconnect' }))
    expect(localStorage.getItem(CONSENT)).toBeNull()
    await press(control())
    expect([consent() !== null, sessionsCreated()]).toEqual([true, 0])
  })
})
