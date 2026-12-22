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
}))

vi.mock('firebase/firestore', () => ({
  doc: (...path: unknown[]) => ({ path: path.slice(1).join('/') }),
  collection: (...path: unknown[]) => ({ path: path.slice(1).join('/') }),
  setDoc: hoisted.setDoc,
  updateDoc: hoisted.updateDoc,
  deleteDoc: hoisted.deleteDoc,
  getDoc: hoisted.getDoc,
  onSnapshot: hoisted.onSnapshot,
  serverTimestamp: () => '__serverTimestamp__',
}))
vi.mock('firebase/functions', () => ({ httpsCallable: () => async () => ({ data: {} }) }))
vi.mock('@/shared/firebase/config', () => ({
  db: { __fake: true }, functionsInstance: { __fake: true }, isFirebaseAvailable: true, auth: null,
}))

import { renderHook, act } from '@testing-library/react'
import { useProjectStore } from '@/shared/state/project-store'
import { useForecastResultsStore } from '@/shared/state/forecast-results-store'
import { useAiConnectivity } from './useAiConnectivity'
import {
  AI_CONSENT_KEY, AI_CONSENT_VERSION, AI_SESSION_ID_KEY, SNAPSHOT_DEBOUNCE_MS,
} from '../constants'

const PROJECT_ID = 'p1'
const SESSION_ID = 'stored-session'
const T = '2026-01-01T00:00:00.000Z'

const pathOf = (call: unknown[]) => (call[0] as { path: string }).path
const snapshotWrites = () => hoisted.setDoc.mock.calls.filter((c) => pathOf(c).includes('/snapshot/'))
/** The consentRead values written to the session document, in order. */
const consentWrites = () =>
  hoisted.updateDoc.mock.calls
    .filter((c) => pathOf(c) === `anonymous_sessions/${SESSION_ID}` && 'consentRead' in (c[1] as object))
    .map((c) => (c[1] as { consentRead: unknown }).consentRead)

const record = (read: boolean, version: number = AI_CONSENT_VERSION) =>
  JSON.stringify({ version, date: T, read })

/** Load the page with a stored session, and wait out the snapshot debounce. */
async function loadPage(localRecord: string | null, relayConsentRead: boolean) {
  localStorage.setItem(AI_SESSION_ID_KEY, SESSION_ID)
  if (localRecord !== null) localStorage.setItem(AI_CONSENT_KEY, localRecord)
  hoisted.getDoc.mockResolvedValue({
    exists: () => true,
    data: () => ({
      consentRead: relayConsentRead,
      expiresAt: { toDate: () => new Date(Date.now() + 3_600_000) },
    }),
  })
  const view = renderHook(() => useAiConnectivity())
  // Two steps: React applies the resumed state only when the first act ends, and
  // the debounce starts then. In one step the control below sees no upload.
  await act(async () => { await vi.advanceTimersByTimeAsync(0) })
  await act(async () => { await vi.advanceTimersByTimeAsync(SNAPSHOT_DEBOUNCE_MS + 100) })
  expect(view.result.current.sessionState.sessionActive).toBe(true)
  return view
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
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
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    hoisted.updateDoc.mockImplementation(async (...args: unknown[]) => {
      if ('consentRead' in (args[1] as object)) throw Object.assign(new Error('refused'), { code: 'unavailable' })
      return undefined
    })
    const { result } = await loadPage(record(false), true)
    expect(consentWrites()).toEqual([false])
    expect(result.current.sessionState.consentRead).toBe(false)
    expect(snapshotWrites()).toHaveLength(0)
    // Logged, so caught: vi.fn hides an unhandled rejection from the runner.
    expect(quiet).toHaveBeenCalledWith('[AI] Failed to restore Read Mode:', expect.any(Error))
    quiet.mockRestore()
    hoisted.updateDoc.mockImplementation(async () => undefined)
  })
})
