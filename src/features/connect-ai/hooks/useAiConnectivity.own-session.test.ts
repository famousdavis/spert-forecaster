// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// This browser resumes only the session it created, and ends any other it finds
// stored. Both places that carry on with a stored id are driven here: the
// page-load effect and startSession.
//
// The relay below is keyed by document path and stamps its own clock on a create,
// so "the value the server read returned" and "another document's id" are real
// assertions. Its cache read (getDoc) answers with a DIFFERENT createdAt, as a
// local estimate would. Rows marked CONTROL are the behaviour that must not
// change; they also prove this harness sees a resume, a write and an upload.

import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest'

type Data = Record<string, unknown>
const relay = vi.hoisted(() => ({
  docs: new Map<string, Record<string, unknown>>(),
  /** Every write, in order: "update path", "set path", "delete path". */
  writes: [] as string[],
  listeners: new Map<string, (snap: unknown) => void>(),
  clock: 1_800_000_000,
  readFails: false,
  teardownFails: false,
  /** Set to hold the next server reads until it resolves. */
  readGate: null as Promise<void> | null,
  /** Set to hold the next creates and snapshot writes until it resolves. */
  setGate: null as Promise<void> | null,
  ended: [] as string[],
  onTeardown: (_id: string): void => {},
}))

vi.mock('firebase/firestore', () => {
  const SERVER_TIME = '__serverTimestamp__'
  const stamp = (data: Data): Data =>
    Object.fromEntries(Object.entries(data).map(([k, v]) =>
      [k, v === SERVER_TIME ? { seconds: ++relay.clock, nanoseconds: 123_456_000, toDate: () => new Date() } : v]))
  const snapOf = (data: Data | undefined) => ({ exists: () => data !== undefined, data: () => data })
  type Ref = { path: string }
  return {
    doc: (...path: unknown[]) => ({ path: path.slice(1).join('/') }),
    serverTimestamp: () => SERVER_TIME,
    setDoc: async (ref: Ref, data: Data) => {
      relay.writes.push(`set ${ref.path}`)
      await relay.setGate
      relay.docs.set(ref.path, stamp(data))
    },
    updateDoc: async (ref: Ref, data: Data) => {
      relay.writes.push(`update ${ref.path}`)
      const old = relay.docs.get(ref.path)
      if (!old) throw Object.assign(new Error('missing'), { code: 'not-found' })
      relay.docs.set(ref.path, { ...old, ...stamp(data) })
    },
    deleteDoc: async (ref: Ref) => {
      relay.writes.push(`delete ${ref.path}`)
      relay.docs.delete(ref.path)
    },
    getDoc: async (ref: Ref) => {
      const data = relay.docs.get(ref.path)
      return snapOf(data && { ...data, createdAt: { seconds: 1, nanoseconds: 1 } })
    },
    getDocFromServer: async (ref: Ref) => {
      await relay.readGate
      if (relay.readFails) throw Object.assign(new Error('offline'), { code: 'unavailable' })
      return snapOf(relay.docs.get(ref.path))
    },
    onSnapshot: (ref: Ref, next: (snap: unknown) => void) => {
      relay.listeners.set(ref.path, next)
      return () => { relay.listeners.delete(ref.path) }
    },
  }
})
vi.mock('firebase/functions', () => ({
  httpsCallable: () => async ({ sessionId }: { sessionId: string }) => {
    relay.onTeardown(sessionId)
    if (relay.teardownFails) throw new Error('unavailable')
    relay.ended.push(sessionId)
    relay.docs.delete(`anonymous_sessions/${sessionId}`)
  },
}))
vi.mock('@/shared/firebase/config', () => ({
  db: { __fake: true }, functionsInstance: { __fake: true }, isFirebaseAvailable: true, auth: null,
}))

import { renderHook, act, cleanup } from '@testing-library/react'
import { syncBus } from '@/shared/firebase/sync-bus'
import { useProjectStore } from '@/shared/state/project-store'
import { useForecastResultsStore } from '@/shared/state/forecast-results-store'
import { useAiConnectivity, type StartOutcome } from './useAiConnectivity'
import { HEARTBEAT_INTERVAL_MS, SNAPSHOT_DEBOUNCE_MS } from '../constants'

const ID_KEY = 'spert_forecaster_ai_session_id'
const CREATED_KEY = 'spert_forecaster_ai_session_created'
const CONSENT_KEY = 'spert_forecaster_ai_consent'
const PENDING_KEY = 'spert_forecaster_ai_teardown_pending'
const OLD = 'old-session'
const T = '2026-01-01T00:00:00.000Z'
const CREATED = { seconds: 1_700_000_000, nanoseconds: 987_654_000 }

const pathOf = (id: string) => `anonymous_sessions/${id}`
const storedId = () => localStorage.getItem(ID_KEY)
const storedRecord = () => JSON.parse(localStorage.getItem(CREATED_KEY) ?? 'null') as unknown
/** Writes that carry on with a session: everything except deleting its snapshot. */
const carriedOn = (id: string) =>
  relay.writes.filter((w) => w.includes(pathOf(id)) && w !== `delete ${pathOf(id)}/snapshot/current`)
const uploads = () => relay.writes.filter((w) => w.startsWith('set ') && w.endsWith('/snapshot/current'))

const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
/** Two steps, as React applies the resumed state only when the first act ends. */
const settle = async () => { await advance(0); await advance(SNAPSHOT_DEBOUNCE_MS + 100) }
const signOut = async () => {
  await act(async () => { syncBus.emit({ type: 'ai:session-teardown', reason: 'signout' }) })
  await settle()
}
const editProject = () => act(async () => {
  useProjectStore.setState({
    forecastInputs: { p1: { remainingBacklog: '250', velocityMean: '20', velocityStdDev: '4' } },
  })
})

/** A live session document at OLD with Read Mode on, stored here with Read Mode chosen. */
function seedStored(record: unknown) {
  relay.docs.set(pathOf(OLD), {
    createdAt: { ...CREATED }, consentRead: true, expiresAt: { toDate: () => new Date(Date.now() + 3_600_000) },
  })
  localStorage.setItem(ID_KEY, OLD)
  localStorage.setItem(CONSENT_KEY, JSON.stringify({ version: 2, date: T, read: true }))
  if (record !== null) localStorage.setItem(CREATED_KEY, typeof record === 'string' ? record : JSON.stringify(record))
}
async function loadPage() {
  const view = renderHook(() => useAiConnectivity())
  await settle()
  return view
}
/** startSession alone: the stored session appears only after the page-load effect has run. */
async function startWithStored(record: unknown) {
  const view = await loadPage()
  seedStored(record)
  const ok = await start(view)
  return { ...view, ok }
}
async function start(view: { result: { current: ReturnType<typeof useAiConnectivity> } }): Promise<StartOutcome> {
  let ok!: StartOutcome
  await act(async () => { ok = await view.result.current.startSession(true) })
  await settle()
  return ok
}

beforeEach(() => {
  vi.useFakeTimers()
  relay.docs.clear()
  relay.listeners.clear()
  Object.assign(relay, { writes: [], ended: [], readFails: false, teardownFails: false, readGate: null, setGate: null, onTeardown: () => {} })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  localStorage.clear()
  useProjectStore.setState({
    projects: [{
      id: 'p1', name: 'Test', unitOfMeasure: 'points', sprintCadenceWeeks: 2 as const,
      firstSprintStartDate: '2026-01-05', createdAt: T, updatedAt: T,
    }],
    sprints: [], viewingProjectId: 'p1', forecastInputs: {}, burnUpConfigs: {},
  })
  useForecastResultsStore.setState({ record: null, isSimulating: null, viewState: {} })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  localStorage.clear()
})

describe('a session this browser creates is recorded', () => {
  it('stores the id with the createdAt the server returned, in one value', async () => {
    expect(await start(await loadPage())).toBe('started')
    const id = storedId()!
    const { seconds, nanoseconds } = relay.docs.get(pathOf(id))!.createdAt as typeof CREATED
    expect(storedRecord()).toEqual({ id, seconds, nanoseconds })
  })

  it('and is resumed by the next page load', async () => {
    const first = await loadPage()
    await start(first)
    const id = storedId()!
    first.unmount()
    relay.writes = []
    const { result } = await loadPage()
    expect(result.current.sessionState).toMatchObject({ sessionActive: true, consentRead: true, sessionId: id })
    expect([storedRecord() !== null, uploads().length > 0, relay.ended]).toEqual([true, true, []])
  })

  it('when the read after the create fails it works now, has no record, and is not resumed later', async () => {
    const first = await loadPage()
    relay.readFails = true
    expect(await start(first)).toBe('started')
    const id = storedId()!
    expect(first.result.current.sessionState).toMatchObject({ sessionActive: true, sessionId: id })
    expect([storedRecord(), uploads().length > 0]).toEqual([null, true])
    first.unmount()

    relay.readFails = false
    relay.writes = []
    const { result } = await loadPage()
    expect(result.current.sessionState.sessionActive).toBe(false)
    expect([carriedOn(id), relay.ended, storedRecord()]).toEqual([[], [id], null])
  })

  it('a sign-out during that read ends the session, and the start does not carry on', async () => {
    const view = await loadPage()
    let open!: () => void
    relay.readGate = new Promise((r) => { open = r })
    let started!: Promise<StartOutcome>
    await act(async () => { started = view.result.current.startSession(true) })
    const id = storedId()!
    await signOut()
    relay.writes = []
    await act(async () => { open() })
    await settle()
    expect(await started).toBe('stopped')
    expect(view.result.current.sessionState.sessionActive).toBe(false)
    expect([carriedOn(id), storedId(), storedRecord(), relay.docs.has(pathOf(id))]).toEqual([[], null, null, false])
  })

  it('a sign-out during that read that cannot end the session leaves no record of it', async () => {
    const view = await loadPage()
    let open!: () => void
    relay.readGate = new Promise((r) => { open = r })
    relay.teardownFails = true
    let started!: Promise<StartOutcome>
    await act(async () => { started = view.result.current.startSession(true) })
    const id = storedId()!
    await signOut()
    await act(async () => { open() })
    await settle()
    expect([await started, storedRecord(), localStorage.getItem(PENDING_KEY)]).toEqual(['stopped', null, id])
  })

  it('a sign-out before the create lands: the session is ended once it has', async () => {
    const view = await loadPage()
    let land!: () => void
    relay.setGate = new Promise((r) => { land = r })
    let started!: Promise<StartOutcome>
    await act(async () => { started = view.result.current.startSession(true) })
    const id = storedId()!
    await signOut()
    expect(relay.docs.has(pathOf(id))).toBe(false) // nothing there yet for that sign-out to end
    await act(async () => { land() })
    await settle()
    expect([await started, relay.docs.has(pathOf(id)), relay.ended]).toEqual(['stopped', false, [id, id]])
  })
})

describe('CONTROL — a stored session with the recorded createdAt is resumed', () => {
  it('on page load', async () => {
    seedStored({ id: OLD, ...CREATED })
    const { result } = await loadPage()
    expect(result.current.sessionState).toMatchObject({ sessionActive: true, consentRead: true, sessionId: OLD })
    expect([uploads().length > 0, relay.ended, storedId()]).toEqual([true, [], OLD])
  })

  it('by startSession', async () => {
    const { result, ok } = await startWithStored({ id: OLD, ...CREATED })
    expect(ok).toBe('started')
    expect(result.current.sessionState).toMatchObject({ sessionActive: true, sessionId: OLD })
    expect([uploads().length > 0, relay.ended, storedId()]).toEqual([true, [], OLD])
  })
})

const NOT_A_MATCH: [string, unknown][] = [
  ['no recorded value', null],
  ['another createdAt (seconds)', { id: OLD, ...CREATED, seconds: CREATED.seconds + 1 }],
  ['another createdAt (nanoseconds only)', { id: OLD, ...CREATED, nanoseconds: CREATED.nanoseconds + 1000 }],
  ['a value recorded for another id', { id: 'another-session', ...CREATED }],
  ['a record that does not parse', '{"id":"old-se'],
]

describe.each(NOT_A_MATCH)('a stored session with %s is not resumed, and is ended', (_name, record) => {
  it('on page load: nothing uploaded, not connected; the next start uses a new id', async () => {
    seedStored(record)
    const view = await loadPage()
    await advance(HEARTBEAT_INTERVAL_MS * 2)
    expect(view.result.current.sessionState).toMatchObject({ sessionActive: false, consentRead: false, sessionId: null })
    expect([carriedOn(OLD), uploads(), relay.listeners.size]).toEqual([[], [], 0])
    expect([relay.ended, storedId(), localStorage.getItem(PENDING_KEY)]).toEqual([[OLD], null, null])
    expect(localStorage.getItem(CREATED_KEY) ?? '').not.toContain(OLD)
    // The Read Mode choice is not the session's: it stays.
    expect(localStorage.getItem(CONSENT_KEY)).not.toBeNull()

    expect(await start(view)).toBe('started')
    expect(storedId()).not.toBe(OLD)
    expect(storedRecord()).toMatchObject({ id: storedId() })
    expect(carriedOn(OLD)).toEqual([])
  })

  it('by startSession: a new session starts under a new id', async () => {
    const { result, ok } = await startWithStored(record)
    expect(ok).toBe('started')
    expect([carriedOn(OLD), relay.ended]).toEqual([[], [OLD]])
    expect(storedId()).not.toBe(OLD)
    expect(storedRecord()).toMatchObject({ id: storedId() })
    expect(result.current.sessionState).toMatchObject({ sessionActive: true, sessionId: storedId() })
  })
})

describe('a stored session that cannot be read from the server is not a match', () => {
  it('on page load: not connected, nothing written, nothing forgotten', async () => {
    seedStored({ id: OLD, ...CREATED })
    relay.readFails = true
    const { result } = await loadPage()
    expect(result.current.sessionState.sessionActive).toBe(false)
    expect([relay.writes, relay.ended, storedId(), storedRecord()]).toEqual([[], [], OLD, { id: OLD, ...CREATED }])
  })

  it('by startSession: the start fails, nothing written, nothing forgotten', async () => {
    const view = await loadPage()
    seedStored({ id: OLD, ...CREATED })
    relay.readFails = true
    expect(await start(view)).toBe('failed')
    expect([relay.writes, relay.ended, storedId(), storedRecord()]).toEqual([[], [], OLD, { id: OLD, ...CREATED }])
  })
})

describe('the session listener', () => {
  const deliver = (createdAt: typeof CREATED) => act(async () => {
    const data = { ...relay.docs.get(pathOf(OLD))!, createdAt, aiLastSeenAt: { toDate: () => new Date() } }
    relay.listeners.get(pathOf(OLD))!({ exists: () => true, data: () => data })
  })

  it('a document with another createdAt ends the session here: no heartbeat or upload follows', async () => {
    seedStored({ id: OLD, ...CREATED })
    const { result } = await loadPage()
    expect(result.current.sessionState.sessionActive).toBe(true)
    relay.writes = []
    // Held, so a failure to stop the heartbeat is not hidden by a missing document.
    relay.teardownFails = true
    await deliver({ ...CREATED, seconds: CREATED.seconds + 60 })
    await editProject()
    await advance(HEARTBEAT_INTERVAL_MS * 2)
    expect(result.current.sessionState).toEqual({ sessionActive: false, aiConnected: false, consentRead: false, sessionId: null, codeUsed: null })
    expect([carriedOn(OLD), relay.listeners.size]).toEqual([[], 0])
  })

  it('and that session is ended, and forgotten here', async () => {
    seedStored({ id: OLD, ...CREATED })
    await loadPage()
    await deliver({ ...CREATED, nanoseconds: CREATED.nanoseconds + 1000 })
    await settle()
    expect([relay.ended, storedId(), storedRecord()]).toEqual([[OLD], null, null])
  })

  it('CONTROL — the recorded createdAt keeps it, and shows the assistant connected', async () => {
    seedStored({ id: OLD, ...CREATED })
    const { result } = await loadPage()
    await deliver({ ...CREATED })
    expect(result.current.sessionState).toMatchObject({ sessionActive: true, aiConnected: true, sessionId: OLD })
    expect(relay.ended).toEqual([])
  })
})

describe('a refused session that cannot be ended yet', () => {
  it('is still stored while its teardown runs', async () => {
    const during: (string | null)[] = []
    relay.onTeardown = () => { during.push(storedId()) }
    seedStored(null)
    await loadPage()
    expect(during).toEqual([OLD])
  })

  it('leaves alone a newer session another tab stores meanwhile', async () => {
    const newer = JSON.stringify({ id: 'newer-session', ...CREATED })
    relay.onTeardown = () => {
      localStorage.setItem(ID_KEY, 'newer-session')
    }
    seedStored(newer) // recorded already, before the refused id is looked at
    await loadPage()
    expect([relay.ended, storedId(), localStorage.getItem(CREATED_KEY)]).toEqual([[OLD], 'newer-session', newer])
  })

  it('is parked, and is not resumed by the next page load or the next start', async () => {
    relay.teardownFails = true
    seedStored(null)
    const first = await loadPage()
    expect([localStorage.getItem(PENDING_KEY), relay.docs.has(pathOf(OLD))]).toEqual([OLD, true])
    first.unmount()

    const second = await loadPage()
    expect(second.result.current.sessionState.sessionActive).toBe(false)
    expect(await start(second)).toBe('started')
    expect([carriedOn(OLD), storedId() === OLD]).toEqual([[], false])
  })

  it('is ended at the next sign-out, with the session that replaced it', async () => {
    relay.teardownFails = true
    const { ok } = await startWithStored(null)
    const next = storedId()!
    expect([ok, next === OLD, relay.ended]).toEqual(['started', false, []])

    relay.teardownFails = false
    await signOut()
    expect([...relay.ended].sort()).toEqual([OLD, next].sort())
    expect([storedId(), storedRecord(), localStorage.getItem(PENDING_KEY)]).toEqual([null, null, null])
  })

  it('a sign-out that fails too keeps both to retry', async () => {
    relay.teardownFails = true
    await startWithStored(null)
    const next = storedId()!
    await signOut()
    expect(localStorage.getItem(PENDING_KEY)).toBe(`${OLD},${next}`)
  })

  it('stays stored when it cannot be parked either, and is still not resumed', async () => {
    relay.teardownFails = true
    seedStored({ id: 'another-session', ...CREATED })
    const setItem = Storage.prototype.setItem
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k: string, v: string) {
      if (k === PENDING_KEY) throw new Error('full')
      setItem.call(this, k, v)
    })
    const first = await loadPage()
    expect(storedId()).toBe(OLD)
    first.unmount()
    const { result } = await loadPage()
    expect([result.current.sessionState.sessionActive, carriedOn(OLD)]).toEqual([false, []])

    relay.teardownFails = false
    await signOut()
    expect([relay.ended, storedId()]).toEqual([[OLD], null])
  })
})

it('a sign-out while startSession is ending a refused session stops that start', async () => {
  const view = await loadPage()
  seedStored(null)
  let open!: () => void
  relay.readGate = new Promise((r) => { open = r })
  let started!: Promise<StartOutcome>
  await act(async () => { started = view.result.current.startSession(true) })
  await signOut()
  await act(async () => { open() })
  await settle()
  expect(await started).toBe('stopped')
  expect([relay.writes.filter((w) => w.startsWith('set ')), storedId(), localStorage.getItem(CONSENT_KEY)]).toEqual([[], null, null])
})
