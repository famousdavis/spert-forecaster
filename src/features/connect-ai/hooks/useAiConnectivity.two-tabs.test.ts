// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// Forecaster open in two tabs of one browser: two hook instances over one
// localStorage, one relay and one set of Web Locks. A tab leaves alone a session
// another tab is creating or holds, and never resumes it without the creation
// record. A session nobody holds is still ended.
//
// The relay is keyed by document path, stamps its own clock on a create, and
// tells every listener when a document changes or goes, so the first tab really
// does find out that its session was ended. jsdom has no navigator.locks; the
// fake grants shared requests at once, as a browser does for a name nobody holds,
// unless told to keep them waiting.

import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest'

type Data = Record<string, unknown>
const relay = vi.hoisted(() => ({
  docs: new Map<string, Record<string, unknown>>(),
  /** Every write, in order: "update path", "set path", "delete path". */
  writes: [] as string[],
  listeners: new Set<{ path: string; next: (snap: unknown) => void }>(),
  clock: 1_800_000_000,
  readFails: false,
  /** Set to hold the server reads begun while it is set, until it resolves. */
  readGate: null as Promise<void> | null,
  /** Set to hold the creates begun while it is set, until it resolves. */
  setGate: null as Promise<void> | null,
  ended: [] as string[],
}))
const snapOf = vi.hoisted(() => (data: Record<string, unknown> | undefined) =>
  ({ exists: () => data !== undefined, data: () => data }))
const tell = vi.hoisted(() => (path: string) => {
  for (const l of [...relay.listeners]) if (l.path === path) l.next(snapOf(relay.docs.get(path)))
})

vi.mock('firebase/firestore', () => {
  const SERVER_TIME = '__serverTimestamp__'
  const stamp = (data: Data): Data =>
    Object.fromEntries(Object.entries(data).map(([k, v]) =>
      [k, v === SERVER_TIME ? { seconds: ++relay.clock, nanoseconds: 123_456_000, toDate: () => new Date() } : v]))
  type Ref = { path: string }
  return {
    doc: (...path: unknown[]) => ({ path: path.slice(1).join('/') }),
    serverTimestamp: () => SERVER_TIME,
    setDoc: async (ref: Ref, data: Data) => {
      relay.writes.push(`set ${ref.path}`)
      await relay.setGate
      relay.docs.set(ref.path, stamp(data))
      tell(ref.path)
    },
    updateDoc: async (ref: Ref, data: Data) => {
      relay.writes.push(`update ${ref.path}`)
      const old = relay.docs.get(ref.path)
      if (!old) throw Object.assign(new Error('missing'), { code: 'not-found' })
      relay.docs.set(ref.path, { ...old, ...stamp(data) })
      tell(ref.path)
    },
    deleteDoc: async (ref: Ref) => {
      relay.writes.push(`delete ${ref.path}`)
      relay.docs.delete(ref.path)
      tell(ref.path)
    },
    getDocFromServer: async (ref: Ref) => {
      const fails = relay.readFails
      await relay.readGate
      if (fails) throw Object.assign(new Error('offline'), { code: 'unavailable' })
      return snapOf(relay.docs.get(ref.path))
    },
    onSnapshot: (ref: Ref, next: (snap: unknown) => void) => {
      const listener = { path: ref.path, next }
      relay.listeners.add(listener)
      return () => { relay.listeners.delete(listener) }
    },
  }
})
vi.mock('firebase/functions', () => ({
  httpsCallable: () => async ({ sessionId }: { sessionId: string }) => {
    relay.ended.push(sessionId)
    relay.docs.delete(`anonymous_sessions/${sessionId}`)
    tell(`anonymous_sessions/${sessionId}`)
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
import { checkStoredSession } from '../lib/ai-session-record'
import { HEARTBEAT_INTERVAL_MS, SNAPSHOT_DEBOUNCE_MS } from '../constants'

const ID_KEY = 'spert_forecaster_ai_session_id'
const CREATED_KEY = 'spert_forecaster_ai_session_created'
const PENDING_KEY = 'spert_forecaster_ai_teardown_pending'
const CONSENT_KEY = 'spert_forecaster_ai_consent'
const T = '2026-01-01T00:00:00.000Z'

type Tab = ReturnType<typeof renderHook<ReturnType<typeof useAiConnectivity>, unknown>>
const pathOf = (id: string) => `anonymous_sessions/${id}`
const storedId = () => localStorage.getItem(ID_KEY)
const storedRecord = () => JSON.parse(localStorage.getItem(CREATED_KEY) ?? 'null') as { id?: string } | null
const sessions = () => [...relay.docs.keys()].filter((p) => p.split('/').length === 2)
const active = (tab: Tab) => tab.result.current.sessionState.sessionActive
const stored = () => JSON.stringify(Object.entries({ ...localStorage }).sort())
const NOTHING = { sessionActive: false, aiConnected: false, consentRead: false, sessionId: null, codeUsed: null }
const signOut = async () => {
  await act(async () => { syncBus.emit({ type: 'ai:session-teardown', reason: 'signout' }) })
  await settle()
}

const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
/** Two steps, as React applies the resumed state only when the first act ends. */
const settle = async () => { await advance(0); await advance(SNAPSHOT_DEBOUNCE_MS + 100) }

/** Every lock held in this browser. `drop` is a crash: the browser lets go, no app code runs. */
const locks = {
  held: new Set<{ name: string }>(),
  pending: new Set<{ name: string }>(),
  /** Set to keep the requests made while it is set waiting, until it resolves. */
  gate: null as Promise<void> | null,
  queryFails: false,
  drop() { this.held.clear() },
}
function installLocks() {
  locks.drop()
  locks.pending.clear()
  Object.assign(locks, { gate: null, queryFails: false })
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: {
      request: async (name: string, ...rest: unknown[]) => {
        const lock = { name }
        if (locks.gate) {
          locks.pending.add(lock)
          await locks.gate
          locks.pending.delete(lock)
        }
        locks.held.add(lock)
        try {
          return await (rest.at(-1) as (l: unknown) => unknown)(lock)
        } finally {
          locks.held.delete(lock)
        }
      },
      query: async () => {
        if (locks.queryFails) throw new Error('no answer')
        return {
          held: [...locks.held].map(({ name }) => ({ name })),
          pending: [...locks.pending].map(({ name }) => ({ name })),
        }
      },
    },
  })
}

async function openTab(): Promise<Tab> {
  const tab = renderHook(() => useAiConnectivity())
  await settle()
  return tab
}
async function press(tab: Tab): Promise<StartOutcome> {
  let outcome!: StartOutcome
  await act(async () => { outcome = await tab.result.current.startSession(true) })
  await settle()
  return outcome
}
/** Tab 1 presses Connect AI; its read of the new session is held until `finish`. */
async function startHeldAtRead() {
  const tab1 = await openTab()
  let open!: () => void
  relay.readGate = new Promise((r) => { open = r })
  let started!: Promise<StartOutcome>
  await act(async () => { started = tab1.result.current.startSession(true) })
  relay.readGate = null // only tab 1's read waits
  const id = storedId()!
  expect([sessions(), storedRecord()]).toEqual([[pathOf(id)], null])
  const finish = async () => {
    await act(async () => { open() })
    await settle()
    return started
  }
  return { tab1, id, finish }
}
/** Tab 1 is connected, but its read of the new session failed: it has no creation record. */
async function startWithoutRecord() {
  const tab1 = await openTab()
  relay.readFails = true
  expect(await press(tab1)).toBe('started')
  relay.readFails = false
  const id = storedId()!
  expect([active(tab1), sessions(), storedRecord()]).toEqual([true, [pathOf(id)], null])
  return { tab1, id }
}

beforeEach(() => {
  vi.useFakeTimers()
  relay.docs.clear()
  relay.listeners.clear()
  Object.assign(relay, { writes: [], ended: [], readFails: false, readGate: null, setGate: null })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  localStorage.clear()
  installLocks()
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
  Reflect.deleteProperty(navigator, 'locks')
  vi.useRealTimers()
  vi.restoreAllMocks()
  localStorage.clear()
})

describe('while the first tab is still starting its session', () => {
  it('opening a second tab leaves it alone, and the first tab connects', async () => {
    const { tab1, id, finish } = await startHeldAtRead()
    const tab2 = await openTab()
    expect([relay.ended, sessions(), storedId()]).toEqual([[], [pathOf(id)], id])
    expect(await finish()).toBe('started')
    await advance(HEARTBEAT_INTERVAL_MS)
    expect([active(tab1), active(tab2), relay.ended, storedRecord()?.id]).toEqual([true, false, [], id])
  })

  it('Connect AI in a second tab leaves it alone, and the first tab connects', async () => {
    const tab2 = await openTab()
    const { tab1, id, finish } = await startHeldAtRead()
    expect(await press(tab2)).toBe('elsewhere')
    expect([relay.ended, sessions(), storedId()]).toEqual([[], [pathOf(id)], id])
    expect(await finish()).toBe('started')
    await advance(HEARTBEAT_INTERVAL_MS)
    expect([active(tab1), relay.ended, storedRecord()?.id]).toEqual([true, [], id])
    // The record is there now, so the next press joins the same session.
    expect(await press(tab2)).toBe('started')
    expect([tab2.result.current.sessionState.sessionId, sessions(), relay.ended]).toEqual([id, [pathOf(id)], []])
  })

  it('Connect AI in a second tab before the session exists on the server starts no second one', async () => {
    const tab2 = await openTab()
    const tab1 = await openTab()
    let land!: () => void
    relay.setGate = new Promise((r) => { land = r })
    let started!: Promise<StartOutcome>
    await act(async () => { started = tab1.result.current.startSession(true) })
    relay.setGate = null
    const id = storedId()!
    expect([await press(tab2), storedId(), sessions()]).toEqual(['elsewhere', id, []])
    await act(async () => { land() })
    await settle()
    expect([await started, storedRecord()?.id, sessions()]).toEqual(['started', id, [pathOf(id)]])
  })

  it('its id is stored only once the lock is granted; a request still waiting does not count as a holder', async () => {
    const tab1 = await openTab()
    let grant!: () => void
    locks.gate = new Promise((r) => { grant = r })
    let started!: Promise<StartOutcome>
    await act(async () => { started = tab1.result.current.startSession(true) })
    expect([locks.pending.size, storedId(), sessions()]).toEqual([1, null, []])
    // The same lock, asked for but not granted: a stored id without a record is ended.
    const [{ name }] = locks.pending
    const waiting = name.split(':')[1]
    localStorage.setItem(ID_KEY, waiting)
    relay.docs.set(pathOf(waiting), {})
    expect(await checkStoredSession(waiting)).toEqual({ status: 'refused' })
    localStorage.removeItem(ID_KEY)
    relay.docs.clear()
    locks.gate = null
    await act(async () => { grant() })
    await settle()
    expect([await started, storedId(), locks.held.size]).toEqual(['started', waiting, 1])
  })

  it('a sign-out while it waits for the lock: no session is made, and the lock is let go', async () => {
    const tab1 = await openTab()
    let grant!: () => void
    locks.gate = new Promise((r) => { grant = r })
    let started!: Promise<StartOutcome>
    await act(async () => { started = tab1.result.current.startSession(true) })
    await signOut()
    await act(async () => { grant() })
    await settle()
    expect([await started, storedId(), localStorage.getItem(CONSENT_KEY), relay.writes, locks.held.size]).toEqual(['stopped', null, null, [], 0])
  })
})

describe('while the first tab is connected to a session it has no creation record of', () => {
  it('opening a second tab leaves it alone', async () => {
    const { tab1, id } = await startWithoutRecord()
    const tab2 = await openTab()
    await advance(HEARTBEAT_INTERVAL_MS)
    expect([relay.ended, sessions(), storedId()]).toEqual([[], [pathOf(id)], id])
    expect([active(tab1), active(tab2)]).toEqual([true, false])
  })

  it('Connect AI in a second tab leaves it alone', async () => {
    const tab2 = await openTab()
    const { tab1, id } = await startWithoutRecord()
    expect(await press(tab2)).toBe('elsewhere')
    await advance(HEARTBEAT_INTERVAL_MS)
    expect([relay.ended, sessions(), storedId()]).toEqual([[], [pathOf(id)], id])
    expect(active(tab1)).toBe(true)
  })

  it.each([['opened', false], ['whose Connect AI is pressed', true]])('a second tab %s learns nothing of it, and writes nothing anywhere', async (_how, presses) => {
    const early = presses ? await openTab() : null
    const { tab1, id } = await startWithoutRecord()
    // An assistant has used the code and Read Mode is off there: a tab that looked would show or change something.
    relay.docs.set(pathOf(id), { ...relay.docs.get(pathOf(id)), tokenHash: 'pairing-1', aiLastSeenAt: { toDate: () => new Date() }, consentRead: false })
    const { listeners, writes } = relay
    const before = { stored: stored(), writes: writes.length, listeners: listeners.size }
    // Only what tab 2 does counts: tab 1's heartbeat is due later than this.
    const tab2 = early ?? await openTab()
    if (presses) await press(tab2)
    expect(tab2.result.current.sessionState).toEqual(NOTHING)
    expect({ stored: stored(), writes: relay.writes.length, listeners: listeners.size }).toEqual(before)
    // Nor later, by a heartbeat or a changed project.
    tab1.unmount()
    const after = relay.writes.length
    await act(async () => {
      useProjectStore.setState({ forecastInputs: { p1: { remainingBacklog: '250', velocityMean: '20', velocityStdDev: '4' } } })
    })
    await advance(HEARTBEAT_INTERVAL_MS * 2)
    expect([relay.writes.length - after, tab2.result.current.sessionState, stored()]).toEqual([0, NOTHING, before.stored])
  })

  it('a sign-out in a second tab ends it', async () => {
    const { tab1, id } = await startWithoutRecord()
    const tab2 = await openTab()
    // That tab alone: the first one is not told here.
    await act(async () => { await tab2.result.current.stopSession() })
    await settle()
    expect([relay.ended, sessions(), storedId()]).toEqual([[id], [], null])
    expect([active(tab1), locks.held.size]).toEqual([false, 0])
  })

  it.each([['opened', false], ['whose Connect AI is pressed', true]])('CONTROL — once its record does not match, a second tab %s ends it although it is held', async (_how, presses) => {
    const early = presses ? await openTab() : null
    const { id } = await startWithoutRecord()
    localStorage.setItem(CREATED_KEY, JSON.stringify({ id, seconds: 1, nanoseconds: 1 }))
    expect(locks.held.size).toBe(1)
    const tab2 = early ?? await openTab()
    if (presses) expect(await press(tab2)).toBe('started')
    expect([relay.ended, sessions().includes(pathOf(id)), storedId() === id]).toEqual([[id], false, false])
    expect(tab2.result.current.sessionState.sessionId).not.toBe(id)
  })

  it('once the first tab closes or crashes, the next tab ends it', async () => {
    const { id } = await startWithoutRecord()
    await openTab()
    expect(relay.ended).toEqual([])
    locks.drop() // a crash: the browser lets go, no code of the first tab runs
    const tab3 = await openTab()
    expect([relay.ended, sessions(), storedId(), active(tab3)]).toEqual([[id], [], null, false])
  })

  it('the first tab itself can start again after its session died there', async () => {
    const { tab1, id } = await startWithoutRecord()
    // The listener is told nothing here; the heartbeat finds the session gone.
    relay.listeners.clear()
    relay.docs.delete(pathOf(id))
    await advance(HEARTBEAT_INTERVAL_MS)
    expect([active(tab1), locks.held.size]).toEqual([false, 1])
    expect(await press(tab1)).toBe('started')
    expect([storedId() === id, storedRecord()?.id, locks.held.size]).toEqual([false, storedId(), 1])
  })
})

describe('the first tab lets go of its session', () => {
  it('at Disconnect', async () => {
    const tab1 = await openTab()
    await press(tab1)
    expect(locks.held.size).toBe(1)
    await act(async () => { await tab1.result.current.stopSession() })
    expect([locks.held.size, sessions()]).toEqual([0, []])
  })

  it('when the session cannot be made', async () => {
    const tab1 = await openTab()
    relay.setGate = Promise.reject(new Error('refused'))
    expect([await press(tab1), locks.held.size, sessions()]).toEqual(['failed', 0, []])
  })
})

describe('CONTROL — where the browser cannot say who holds a session, one without a record is ended', () => {
  it.each([
    ['no Web Locks', () => { Reflect.deleteProperty(navigator, 'locks') }],
    ['a query that fails', () => { locks.queryFails = true }],
  ])('%s: a second tab opened, and one whose Connect AI is pressed', async (_name, without) => {
    without()
    const { id } = await startWithoutRecord()
    const tab2 = await openTab()
    expect([relay.ended, storedId(), active(tab2)]).toEqual([[id], null, false])

    const again = await startWithoutRecord()
    expect(await press(tab2)).toBe('started')
    expect([relay.ended, storedRecord()?.id]).toEqual([[id, again.id], storedId()])
    expect([localStorage.getItem(PENDING_KEY), sessions()]).toEqual([null, [pathOf(storedId()!)]])
  })
})

describe('CONTROL — what a second tab does with a session nobody is starting or holds', () => {
  it('a recorded session is resumed by a second tab, and by its Connect AI', async () => {
    const pressing = await openTab()
    const tab1 = await openTab()
    expect(await press(tab1)).toBe('started')
    const id = storedId()!
    const opened = await openTab()
    expect(opened.result.current.sessionState).toMatchObject({ sessionActive: true, sessionId: id })
    expect(await press(pressing)).toBe('started')
    expect(pressing.result.current.sessionState).toMatchObject({ sessionActive: true, sessionId: id })
    expect([relay.ended, sessions()]).toEqual([[], [pathOf(id)]])
  })

  it('no record, first tab closed: the next tab does not resume it, and ends it', async () => {
    const { tab1, id } = await startWithoutRecord()
    tab1.unmount()
    await settle() // the browser has let go of the closed tab's lock
    const tab2 = await openTab()
    expect([active(tab2), relay.ended, sessions(), storedId()]).toEqual([false, [id], [], null])
  })

  it('a sign-out ends the session of a start that is still waiting', async () => {
    const { tab1, id, finish } = await startHeldAtRead()
    await signOut()
    expect(await finish()).toBe('stopped')
    expect([active(tab1), relay.ended.includes(id), sessions(), storedId()]).toEqual([false, true, [], null])
  })
})
