// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// Read Mode on page load comes from this browser's own consent record, never
// from the session document: the record is what the user chose.
//
// "Nothing was uploaded" is also what a hook that never resumed looks like. Each
// such row therefore asserts that the session DID resume, and the local-on /
// relay-on row is the control that proves this harness sees an upload.

import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest'

const hoisted = vi.hoisted(() => ({
  setDoc: vi.fn(async (..._args: unknown[]) => undefined),
  updateDoc: vi.fn(async (..._args: unknown[]) => undefined),
  deleteDoc: vi.fn(async (..._args: unknown[]) => undefined),
  getDoc: vi.fn(
    async (
      ..._args: unknown[]
    ): Promise<{ exists: () => boolean; data: () => Record<string, unknown> | undefined }> => ({
      exists: () => false,
      data: () => undefined,
    })
  ),
  onSnapshot: vi.fn((..._args: unknown[]) => () => undefined),
  endOnServer: vi.fn(async (..._args: unknown[]) => ({ data: {} })),
}))

vi.mock('firebase/firestore', () => ({
  doc: (...path: unknown[]) => ({ path: path.slice(1).join('/') }),
  collection: (...path: unknown[]) => ({ path: path.slice(1).join('/') }),
  setDoc: hoisted.setDoc,
  updateDoc: hoisted.updateDoc,
  deleteDoc: hoisted.deleteDoc,
  getDocFromServer: hoisted.getDoc,
  onSnapshot: hoisted.onSnapshot,
  serverTimestamp: () => '__serverTimestamp__',
}))
vi.mock('firebase/functions', () => ({ httpsCallable: () => hoisted.endOnServer }))
vi.mock('@/shared/firebase/config', () => ({
  db: { __fake: true }, functionsInstance: { __fake: true }, isFirebaseAvailable: true, auth: null,
}))

import { renderHook, act } from '@testing-library/react'
import { useProjectStore } from '@/shared/state/project-store'
import { useForecastResultsStore } from '@/shared/state/forecast-results-store'
import { useAiConnectivity } from './useAiConnectivity'
import {
  AI_CONSENT_KEY, AI_CONSENT_VERSION, AI_SESSION_CREATED_KEY, AI_SESSION_ID_KEY, SNAPSHOT_DEBOUNCE_MS,
} from '../constants'

const PROJECT_ID = 'p1'
const SESSION_ID = 'stored-session'
const T = '2026-01-01T00:00:00.000Z'
const CREATED = { seconds: 1_700_000_000, nanoseconds: 123_000 }

const pathOf = (call: unknown[]) => (call[0] as { path: string }).path
const snapshotWrites = () => hoisted.setDoc.mock.calls.filter((c) => pathOf(c).includes('/snapshot/'))
/** The consentRead values written to the session document, in order. */
const consentWrites = () =>
  hoisted.updateDoc.mock.calls
    .filter((c) => pathOf(c) === `anonymous_sessions/${SESSION_ID}` && 'consentRead' in (c[1] as object))
    .map((c) => (c[1] as { consentRead: unknown }).consentRead)

const snapshotDeletes = () =>
  hoisted.deleteDoc.mock.calls.filter((c) => pathOf(c) === `anonymous_sessions/${SESSION_ID}/snapshot/current`)
const storedRead = () => (JSON.parse(localStorage.getItem(AI_CONSENT_KEY)!) as { read: boolean }).read
/** Let everything pending settle, the snapshot debounce included. */
const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(SNAPSHOT_DEBOUNCE_MS + 100) })
/** Answer the consentRead writes with `answer`; every other update succeeds. */
const answerConsentWrites = (answer: () => Promise<undefined>) =>
  hoisted.updateDoc.mockImplementation(async (...args: unknown[]) =>
    'consentRead' in (args[1] as object) ? answer() : undefined)
const refuse = async (): Promise<undefined> => {
  throw Object.assign(new Error('refused'), { code: 'unavailable' })
}

const record = (read: boolean, version: number = AI_CONSENT_VERSION) =>
  JSON.stringify({ version, date: T, read })

/** Load the page with a stored session this browser created, and wait out the snapshot debounce. */
async function loadPage(localRecord: string | null, relayConsentRead: boolean) {
  localStorage.setItem(AI_SESSION_ID_KEY, SESSION_ID)
  localStorage.setItem(AI_SESSION_CREATED_KEY, JSON.stringify({ id: SESSION_ID, ...CREATED }))
  if (localRecord !== null) localStorage.setItem(AI_CONSENT_KEY, localRecord)
  hoisted.getDoc.mockResolvedValue({
    exists: () => true,
    data: () => ({
      createdAt: CREATED,
      consentRead: relayConsentRead,
      expiresAt: { toDate: () => new Date(Date.now() + 3_600_000) },
    }),
  })
  const view = renderHook(() => useAiConnectivity())
  // Two steps: React applies the resumed state only when the first act ends, and
  // the debounce starts then. In one step the control below sees no upload.
  await act(async () => { await vi.advanceTimersByTimeAsync(0) })
  await settle()
  expect(view.result.current.sessionState.sessionActive).toBe(true)
  return view
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  hoisted.updateDoc.mockImplementation(async () => undefined)
  hoisted.deleteDoc.mockImplementation(async () => undefined)
  vi.spyOn(console, 'error').mockImplementation(() => {})
  localStorage.clear()
  useProjectStore.setState({
    projects: [{
      id: PROJECT_ID, name: 'Test', unitOfMeasure: 'points', sprintCadenceWeeks: 2 as const,
      firstSprintStartDate: '2026-01-05', createdAt: T, updatedAt: T,
    }],
    sprints: [],
    viewingProjectId: PROJECT_ID,
    forecastInputs: {},
    burnUpConfigs: {},
  })
  useForecastResultsStore.setState({ record: null, isSimulating: null, viewState: {} })
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  localStorage.clear()
})

describe('Read Mode on page load is the choice stored in this browser', () => {
  it('local off, relay on: stays off, uploads nothing, writes off back', async () => {
    const { result } = await loadPage(record(false), true)
    expect(snapshotWrites()).toHaveLength(0)
    expect(result.current.sessionState.consentRead).toBe(false)
    expect(consentWrites()).toEqual([false])
  })

  it('CONTROL — local on, relay on: stays on, uploads, writes nothing back', async () => {
    const { result } = await loadPage(record(true), true)
    expect(snapshotWrites().length).toBeGreaterThan(0)
    expect(result.current.sessionState.consentRead).toBe(true)
    expect(consentWrites()).toEqual([])
  })

  it('local on, relay off: stays on, writes on back', async () => {
    const { result } = await loadPage(record(true), false)
    expect(result.current.sessionState.consentRead).toBe(true)
    expect(snapshotWrites().length).toBeGreaterThan(0)
    expect(consentWrites()).toEqual([true])
  })

  it.each([
    ['no record', null],
    ['a record for another consent version', record(true, AI_CONSENT_VERSION + 1)],
    ['a record that does not parse', '{"version":1,"read":tr'],
    ['a record whose read is not a boolean', JSON.stringify({ version: AI_CONSENT_VERSION, read: 'yes' })],
  ])('%s, relay on: off, uploads nothing, writes off back', async (_name, stored) => {
    const { result } = await loadPage(stored, true)
    expect(snapshotWrites()).toHaveLength(0)
    expect(result.current.sessionState.consentRead).toBe(false)
    expect(consentWrites()).toEqual([false])
  })

  it('a refused write-back leaves Read Mode on the local choice', async () => {
    answerConsentWrites(refuse)
    const { result } = await loadPage(record(false), true)
    expect(consentWrites()).toEqual([false])
    expect(result.current.sessionState.consentRead).toBe(false)
    expect(snapshotWrites()).toHaveLength(0)
    // Logged, so caught: vi.fn hides an unhandled rejection from the runner.
    expect(console.error).toHaveBeenCalledWith('[AI] Failed to restore Read Mode:', expect.any(Error))
  })
})

describe('a copy left on the relay while the local choice is off', () => {
  it('is deleted, and the pairing survives', async () => {
    const { result } = await loadPage(record(false), true)
    expect(snapshotDeletes()).toHaveLength(1)
    expect(result.current.sessionState).toMatchObject({
      sessionActive: true, consentRead: false, sessionId: SESSION_ID,
    })
    expect(localStorage.getItem(AI_SESSION_ID_KEY)).toBe(SESSION_ID)
    expect(hoisted.endOnServer).not.toHaveBeenCalled()
  })

  it('a failed delete does not stop the resume or turn Read Mode on', async () => {
    hoisted.deleteDoc.mockImplementation(refuse)
    const { result } = await loadPage(record(false), true)
    expect(snapshotDeletes()).toHaveLength(1)
    expect(result.current.sessionState).toMatchObject({ sessionActive: true, consentRead: false })
    expect(consentWrites()).toEqual([false])
    expect(snapshotWrites()).toHaveLength(0)
  })

  it('nothing is deleted while the local choice is on', async () => {
    await loadPage(record(true), true)
    await loadPage(record(true), false)
    expect(snapshotDeletes()).toHaveLength(0)
  })
})

describe('local on, relay off: the write-back lands before the first snapshot', () => {
  it('sends no snapshot until the session document write has resolved', async () => {
    let land!: () => void
    answerConsentWrites(() => new Promise((resolve) => { land = () => resolve(undefined) }))
    const { result } = await loadPage(record(true), false)
    await settle()
    expect(consentWrites()).toEqual([true])
    expect(snapshotWrites()).toHaveLength(0)

    await act(async () => { land() })
    await settle()
    expect(snapshotWrites().length).toBeGreaterThan(0)
    expect(result.current.sessionState.consentRead).toBe(true)
  })

  it('refused: sends no snapshot on this load, shows off, and keeps the choice for the next', async () => {
    answerConsentWrites(refuse)
    const { result } = await loadPage(record(true), false)
    act(() => {
      useProjectStore.setState({
        forecastInputs: { [PROJECT_ID]: { remainingBacklog: '250', velocityMean: '20', velocityStdDev: '4' } },
      })
    })
    await settle()
    expect(consentWrites()).toEqual([true])
    expect(snapshotWrites()).toHaveLength(0)
    expect(result.current.sessionState).toMatchObject({ sessionActive: true, consentRead: false })
    expect(storedRead()).toBe(true)
  })

  it('a session ended while the write is on its way does not come back', async () => {
    let land!: () => void
    answerConsentWrites(() => new Promise((resolve) => { land = () => resolve(undefined) }))
    const { result } = await loadPage(record(true), false)
    await act(async () => { await result.current.stopSession() })
    expect(hoisted.endOnServer).toHaveBeenCalled() // the control for the row that says it was not
    await act(async () => { land() })
    await settle()
    expect(result.current.sessionState).toMatchObject({ sessionActive: false, consentRead: false })
    expect(snapshotWrites()).toHaveLength(0)
  })
})

describe('Disconnect and sign-out remove the recorded choice for good', () => {
  it('a Read Mode change still on its way then does not store it again', async () => {
    const { result } = await loadPage(record(false), false)
    let land!: () => void
    answerConsentWrites(() => new Promise((resolve) => { land = () => resolve(undefined) }))
    let change!: Promise<boolean>
    await act(async () => { change = result.current.changePermissions(true) })
    await act(async () => { await result.current.stopSession() })
    await act(async () => { land(); await change })
    // A choice on record is what lets the launcher start without asking.
    expect([localStorage.getItem(AI_SESSION_ID_KEY), localStorage.getItem(AI_CONSENT_KEY)]).toEqual([null, null])
    await settle()
    expect(snapshotWrites()).toHaveLength(0)
  })
})

describe('turning Read Mode off is recorded in this browser first', () => {
  it('a page closed before the relay answers loads with Read Mode off', async () => {
    const first = await loadPage(record(true), true)
    answerConsentWrites(() => new Promise(() => {}))
    await act(async () => { void first.result.current.changePermissions(false) })
    expect(consentWrites()).toEqual([false]) // sent, and never answered
    first.unmount()

    vi.clearAllMocks()
    hoisted.updateDoc.mockImplementation(async () => undefined)
    // What the relay still says; the local record is whatever the page left behind.
    const { result } = await loadPage(localStorage.getItem(AI_CONSENT_KEY), true)
    expect(result.current.sessionState.consentRead).toBe(false)
    expect(snapshotWrites()).toHaveLength(0)
  })

  it('a refused relay write leaves the record and the panel off, and still deletes the copy', async () => {
    const { result } = await loadPage(record(true), true)
    const before = snapshotWrites().length
    answerConsentWrites(refuse)
    let ok!: boolean
    await act(async () => { ok = await result.current.changePermissions(false) })
    await settle()
    expect(ok).toBe(false)
    expect(storedRead()).toBe(false)
    expect(result.current.sessionState).toMatchObject({ sessionActive: true, consentRead: false })
    expect(snapshotDeletes()).toHaveLength(1)
    expect(snapshotWrites()).toHaveLength(before)
  })

  it('turning it on is still recorded only once the relay has it', async () => {
    const { result } = await loadPage(record(false), false)
    answerConsentWrites(refuse)
    await act(async () => { await result.current.changePermissions(true) })
    expect(storedRead()).toBe(false)
    expect(result.current.sessionState.consentRead).toBe(false)
  })
})
