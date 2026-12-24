// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// The Connect AI session ends when the account's session does: the REAL shared steps, the real `replaceFirestore`, the
// hook and the notice, on a fake Firebase. The fake keeps the one property that matters here, as the real client has it:
// a write still on its way when its Firestore instance is replaced never settles. The same cases on the real clients:
// `useAiConnectivity.account-ends.emu.test.tsx`.
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest'

type Data = Record<string, unknown>
type Db = { ended: boolean }
type Ref = { db: Db; path: string }
const relay = vi.hoisted(() => {
  process.env.NEXT_PUBLIC_FIREBASE_API_KEY = 'fake'
  process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID = 'demo'
  return {
    docs: new Map<string, Record<string, unknown>>(),
    clock: 1_800_000_000,
    swaps: 0,
    /** Every write asked for, in order: "set path", "update path", "delete path". */
    writes: [] as string[],
    /** The names of the Web Locks held. */
    locks: new Set<string>(),
    /** The server function: the ids it was asked to end, and whether it answers. */
    asked: [] as string[],
    silent: false,
  }
})

vi.mock('firebase/app', () => ({ getApps: () => [], initializeApp: () => ({}) }))
vi.mock('firebase/auth', () => ({ getAuth: () => ({}), signOut: async () => {} }))
vi.mock('firebase/firestore', () => {
  const SERVER_TIME = '__serverTimestamp__'
  const stamp = (data: Data): Data =>
    Object.fromEntries(Object.entries(data).map(([k, v]) =>
      [k, v === SERVER_TIME ? { seconds: ++relay.clock, nanoseconds: 123_456_000, toDate: () => new Date() } : v]))
  /** A round trip to the server; it never comes back once the instance has been replaced. */
  const trip = (db: Db) => new Promise<void>((resolve) => { setTimeout(() => { if (!db.ended) resolve() }, 5) })
  return {
    memoryLocalCache: () => ({}),
    initializeFirestore: (): Db => ({ ended: false }),
    terminate: async (db: Db) => { relay.swaps++; db.ended = true },
    doc: (db: Db, ...path: string[]): Ref => ({ db, path: path.join('/') }),
    serverTimestamp: () => SERVER_TIME,
    setDoc: async (ref: Ref, data: Data) => { relay.writes.push(`set ${ref.path}`); await trip(ref.db); relay.docs.set(ref.path, stamp(data)) },
    updateDoc: async (ref: Ref, data: Data) => {
      relay.writes.push(`update ${ref.path}`)
      await trip(ref.db)
      const old = relay.docs.get(ref.path)
      if (!old) throw Object.assign(new Error('missing'), { code: 'not-found' })
      relay.docs.set(ref.path, { ...old, ...stamp(data) })
    },
    deleteDoc: async (ref: Ref) => { relay.writes.push(`delete ${ref.path}`); await trip(ref.db); relay.docs.delete(ref.path) },
    getDocFromServer: async (ref: Ref) => {
      await trip(ref.db)
      const data = relay.docs.get(ref.path)
      return { exists: () => data !== undefined, data: () => data }
    },
    onSnapshot: () => () => {},
  }
})
vi.mock('firebase/functions', () => ({
  getFunctions: () => ({}),
  httpsCallable: () => async ({ sessionId }: { sessionId: string }) => {
    relay.asked.push(sessionId)
    if (relay.silent) await new Promise(() => {})
    for (const path of [...relay.docs.keys()]) if (path.startsWith(`anonymous_sessions/${sessionId}`)) relay.docs.delete(path)
  },
}))

import { act, cleanup, render } from '@testing-library/react'
import { endConnectAi } from '@/features/account/lib/authSteps'
import { runSharedSteps, type SharedStepOptions } from '@/features/account/lib/sessionSteps'
import { useProjectStore } from '@/shared/state/project-store'
import { useForecastResultsStore } from '@/shared/state/forecast-results-store'
import { AiTeardownBanner } from '../components/AiTeardownBanner'
import { SNAPSHOT_DEBOUNCE_MS } from '../constants'
import { useAiConnectivity, type StartOutcome, type UseAiConnectivityResult } from './useAiConnectivity'

const KEYS = { id: 'spert_forecaster_ai_session_id', record: 'spert_forecaster_ai_session_created', consent: 'spert_forecaster_ai_consent' }
const ENDING_KEY = 'spert_forecaster_ai_ending'
const T = '2026-01-01T00:00:00.000Z'
const WARNING = 'Your AI assistant may still be connected.'

const ENDINGS: [string, Omit<SharedStepOptions, 'uid'>][] = [
  ['a sign-out by choice', { removeHint: true, byChoice: true, signOut: true }],
  ['a sign-out in another tab', { removeHint: true, byChoice: false, signOut: false }],
  ['the Terms changed', { removeHint: true, byChoice: false, signOut: true }],
  ['a change of person', { removeHint: false, byChoice: false, signOut: false }],
]
const BY_CHOICE = ENDINGS[0][1]

const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
/** Two steps, as React applies the resumed state only when the first act ends. */
const settle = async () => { await advance(100); await advance(SNAPSHOT_DEBOUNCE_MS + 100) }
const setOnline = (value: boolean) => Object.defineProperty(navigator, 'onLine', { configurable: true, value })
/** The three things a later load would need to carry on with a session. */
const kept = () => Object.values(KEYS).filter((k) => localStorage.getItem(k) !== null)
const docs = () => [...relay.docs.keys()]

async function openPage() {
  useProjectStore.setState({
    projects: [{ id: 'p1', name: 'Test', unitOfMeasure: 'points', sprintCadenceWeeks: 2 as const, firstSprintStartDate: '2026-01-05', createdAt: T, updatedAt: T }],
    sprints: [], viewingProjectId: 'p1', forecastInputs: {}, burnUpConfigs: {},
  })
  const ai: { current: UseAiConnectivityResult } = { current: null! }
  function Page() {
    ai.current = useAiConnectivity()
    return <AiTeardownBanner />
  }
  const view = render(<Page />)
  await settle()
  return {
    ai,
    active: () => ai.current.sessionState.sessionActive,
    warned: () => view.container.textContent!.includes(WARNING),
    /** The page is gone: nothing it was waiting for happens any more. */
    close: () => { view.unmount(); vi.clearAllTimers() },
  }
}
async function start(page: { ai: { current: UseAiConnectivityResult } }): Promise<StartOutcome> {
  let outcome!: Promise<StartOutcome>
  act(() => { outcome = page.ai.current.startSession(true) })
  await settle()
  return outcome
}
async function connectedPage() {
  const page = await openPage()
  expect(await start(page)).toBe('started')
  const id = localStorage.getItem(KEYS.id)!
  expect([docs(), kept().length]).toEqual([[`anonymous_sessions/${id}`, `anonymous_sessions/${id}/snapshot/current`], 3])
  return { ...page, id }
}
/** The shared steps, and a moment for what they set going: far less than the teardown's limit. */
async function end(opts: Omit<SharedStepOptions, 'uid'>) {
  await act(async () => {
    const steps = runSharedSteps({ uid: 'u1', ...opts })
    await vi.advanceTimersByTimeAsync(100)
    await steps
  })
}

const edit = () => act(() => {
  useProjectStore.setState({ forecastInputs: { p1: { remainingBacklog: '250', velocityMean: '20', velocityStdDev: '4' } } })
})

beforeEach(() => {
  vi.useFakeTimers()
  relay.docs.clear()
  Object.assign(relay, { swaps: 0, asked: [], silent: false, writes: [] })
  relay.locks.clear()
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: {
      request: async (name: string, _o: unknown, run: () => Promise<unknown>) => {
        relay.locks.add(name)
        try { return await run() } finally { relay.locks.delete(name) }
      },
      query: async () => ({ held: [...relay.locks].map((name) => ({ name })), pending: [] }),
    },
  })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  localStorage.clear()
  setOnline(true)
  useForecastResultsStore.setState({ record: null, isSimulating: null, viewState: {} })
})
afterEach(() => {
  cleanup()
  Reflect.deleteProperty(navigator, 'locks')
  setOnline(true)
  vi.useRealTimers()
  vi.restoreAllMocks()
  localStorage.clear()
})

describe.each(ENDINGS)('%s', (_name, opts) => {
  it('the server ends the session promptly, and this browser keeps nothing of it', async () => {
    const page = await connectedPage()
    await end(opts)
    expect([relay.swaps, kept(), relay.asked, docs()]).toEqual([1, [], [page.id], []])
    expect([page.active(), page.warned()]).toEqual([false, false])
  })

  it('this tab holds the session no longer', async () => {
    const page = await connectedPage()
    expect([...relay.locks]).toEqual([`spert-forecaster-ai:${page.id}`])
    await end(opts)
    expect([...relay.locks]).toEqual([])
  })

  it('and the page closes at once: the next load ends the session and does not carry on with it', async () => {
    const page = await connectedPage()
    relay.silent = true
    act(() => { void runSharedSteps({ uid: 'u1', ...opts }) })
    page.close()
    // What the next load finds: the session's id under the key for endings, and nothing else of it.
    expect([kept(), localStorage.getItem(ENDING_KEY)]).toEqual([[], page.id])

    Object.assign(relay, { silent: false, asked: [] })
    const next = await openPage()
    expect([next.active(), kept(), relay.asked, docs(), next.warned()]).toEqual([false, [], [page.id], [], false])
    expect(localStorage.getItem(ENDING_KEY)).toBeNull()
  })
})

it('an id under the key for endings is never a session to carry on with, even while the server is silent', async () => {
  const page = await connectedPage()
  relay.silent = true
  act(() => { void runSharedSteps({ uid: 'u1', ...BY_CHOICE }) })
  page.close()
  relay.writes = []
  const next = await openPage()
  await advance(12_000)
  // The session is still on the server; this load only asks for its end.
  expect([docs().includes(`anonymous_sessions/${page.id}`), next.active(), kept()]).toEqual([true, false, []])
  expect(relay.writes.filter((w) => !w.startsWith('delete '))).toEqual([])
})

describe('the server cannot be reached', () => {
  it('offline: nothing is kept, the person is told, and it ends once online', async () => {
    const page = await connectedPage()
    setOnline(false)
    await end(BY_CHOICE)
    expect([kept(), relay.asked, page.warned()]).toEqual([[], [], true])
    setOnline(true)
    act(() => { window.dispatchEvent(new Event('online')) })
    await settle()
    expect([relay.asked, docs(), page.warned()]).toEqual([[page.id], [], false])
  })

  it('it never answers: nothing is kept from the start, the person is told after the limit, and the next load ends it', async () => {
    const page = await connectedPage()
    relay.silent = true
    await end(BY_CHOICE)
    expect([kept(), relay.asked, page.warned()]).toEqual([[], [page.id], false])
    await advance(10_000)
    expect([kept(), page.warned()]).toEqual([[], true])
    page.close()

    relay.silent = false
    const next = await openPage()
    expect([next.active(), docs(), next.warned()]).toEqual([false, [], false])
  })

  it('the page closes at once and the next load is offline: the person is told there, and it ends once online', async () => {
    const page = await connectedPage()
    relay.silent = true
    act(() => { void runSharedSteps({ uid: 'u1', ...BY_CHOICE }) })
    page.close()

    Object.assign(relay, { silent: false, asked: [] })
    setOnline(false)
    const next = await openPage()
    expect([next.active(), kept(), next.warned()]).toEqual([false, [], true])
    setOnline(true)
    act(() => { window.dispatchEvent(new Event('online')) })
    await settle()
    expect([relay.asked, docs(), next.warned()]).toEqual([[page.id], [], false])
  })
})

it('signing in from this browser\'s own projects ends it too', async () => {
  const page = await connectedPage()
  await act(async () => { endConnectAi(); await vi.advanceTimersByTimeAsync(100) })
  expect([relay.swaps, kept(), relay.asked, docs(), page.active()]).toEqual([0, [], [page.id], [], false])
})

it('another tab ends it while this one has no answer yet: no warning, then or later', async () => {
  const page = await connectedPage()
  relay.silent = true
  await end(BY_CHOICE)
  relay.silent = false
  const other = await openPage()
  expect([relay.asked, docs()]).toEqual([[page.id, page.id], []])
  await advance(12_000) // this tab's own request has timed out
  expect([page.warned(), other.warned(), Object.keys(localStorage).filter((k) => k.startsWith('spert_forecaster_ai'))]).toEqual([false, false, []])
})

describe('the browser\'s storage is full, so the ending cannot be noted', () => {
  const refuseNotes = () => {
    const setItem = Storage.prototype.setItem
    return vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k: string, v: string) {
      if (k === ENDING_KEY || k === 'spert_forecaster_ai_teardown_pending') throw new Error('full')
      setItem.call(this, k, v)
    })
  }

  it('the id alone stays; the next load ends the session and does not carry on with it', async () => {
    const page = await connectedPage()
    const full = refuseNotes()
    relay.silent = true
    await end(BY_CHOICE)
    expect([kept(), [...relay.locks]]).toEqual([[KEYS.id], []])
    page.close()

    full.mockRestore()
    Object.assign(relay, { silent: false, asked: [] })
    const next = await openPage()
    expect([next.active(), kept(), relay.asked, docs()]).toEqual([false, [], [page.id], []])
  })

  it('nothing stays once the server has answered', async () => {
    await connectedPage()
    refuseNotes()
    await end(BY_CHOICE)
    expect([kept(), docs()]).toEqual([[], []])
  })
})

describe('the copy the assistant reads', () => {
  const openNextProject = () => useProjectStore.setState({
    projects: [{ id: 'p2', name: 'Next', unitOfMeasure: 'points', sprintCadenceWeeks: 2 as const, firstSprintStartDate: '2026-01-05', createdAt: T, updatedAt: T }], viewingProjectId: 'p2',
  })

  it('one due when the session ends is not written', async () => {
    const page = await connectedPage()
    edit()
    await advance(SNAPSHOT_DEBOUNCE_MS - 500)
    relay.silent = true
    await end(BY_CHOICE)
    relay.writes = []
    act(openNextProject)
    await advance(SNAPSHOT_DEBOUNCE_MS * 2)
    expect([relay.writes, page.active()]).toEqual([[], false])
  })

  it('CONTROL — with no ending, that one is written', async () => {
    const page = await connectedPage()
    relay.writes = []
    edit()
    await advance(SNAPSHOT_DEBOUNCE_MS + 100)
    expect(relay.writes).toContain(`set anonymous_sessions/${page.id}/snapshot/current`)
  })

  it.each([['', false], [', also when Read Mode was just being turned off', true]])('a session started right after is a new one, has its copy at once, and stays this browser\'s%s', async (_when, readOff) => {
    const page = await connectedPage()
    relay.silent = true
    if (readOff) {
      // Read Mode off has reached the server; the delete of its copy is on its way.
      await act(async () => { void page.ai.current.changePermissions(false); await vi.advanceTimersByTimeAsync(7) })
      expect(relay.writes.at(-1)).toBe(`delete anonymous_sessions/${page.id}/snapshot/current`)
    }
    await end(BY_CHOICE)
    openNextProject()
    expect(await start(page)).toBe('started') // some 2 s, far less than the limit of 10 s
    const id = localStorage.getItem(KEYS.id)
    expect([id === page.id, docs().includes(`anonymous_sessions/${id}/snapshot/current`)]).toEqual([false, true])
    await advance(12_000)
    expect([localStorage.getItem(KEYS.id) === id, kept().length, page.active()]).toEqual([true, 3, true])
  })
})

describe('CONTROL', () => {
  it('Disconnect, where the connection is not replaced', async () => {
    const page = await connectedPage()
    await act(async () => { void page.ai.current.stopSession(); await vi.advanceTimersByTimeAsync(100) })
    expect([relay.swaps, kept(), relay.asked, docs(), page.active()]).toEqual([0, [], [page.id], [], false])
  })

  it('Read Mode off deletes the copy, and keeps the session and its keys', async () => {
    const page = await connectedPage()
    await act(async () => { void page.ai.current.changePermissions(false); await vi.advanceTimersByTimeAsync(100) })
    edit()
    await advance(SNAPSHOT_DEBOUNCE_MS + 100)
    expect([docs(), kept().length, relay.asked, page.active()]).toEqual([[`anonymous_sessions/${page.id}`], 3, [], true])
  })

  it('a reload with no ending carries on with the session', async () => {
    const page = await connectedPage()
    page.close()
    const next = await openPage()
    expect([next.active(), next.ai.current.sessionState.sessionId, relay.asked]).toEqual([true, page.id, []])
  })

  it('a write on its way when the connection is replaced never settles', async () => {
    const { deleteDoc, doc } = await import('firebase/firestore')
    const config = await import('@/shared/firebase/config')
    const settled = vi.fn()
    void deleteDoc(doc(config.db!, 'a', 'b')).then(settled, settled)
    await config.replaceFirestore()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(settled).not.toHaveBeenCalled()
    void deleteDoc(doc(config.db!, 'a', 'b')).then(settled, settled)
    await vi.advanceTimersByTimeAsync(100)
    expect(settled).toHaveBeenCalledTimes(1)
  })
})
