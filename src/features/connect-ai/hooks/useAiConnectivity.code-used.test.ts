// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// Two facts the entry point needs from the hook (v0.57.0):
// - `codeUsed`: when an assistant last used this session's code. The relay writes a new `tokenHash` on the session
//   document at every pairing, so a value that differs from the last one held is a pairing just now, and one already
//   there before a resume is a pairing at an unknown time.
// - what a start came to: 'started', 'failed', 'starting' (another start runs and is in its time limit) or 'stopped'
//   (a sign-out or Disconnect), and `onSlow` once the time limit has passed.
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest'

type Data = Record<string, unknown>
const relay = vi.hoisted(() => ({
  docs: new Map<string, Data>(),
  next: new Map<string, (snap: unknown) => void>(),
  fail: new Map<string, (err: unknown) => void>(),
  /** Set to hold every create until it resolves. */
  gate: null as Promise<void> | null,
  readFails: false,
  createFails: false,
}))
vi.mock('firebase/firestore', () => {
  type Ref = { path: string }
  const snapOf = (d: Data | undefined) => ({ exists: () => d !== undefined, data: () => d })
  return {
    doc: (...path: unknown[]) => ({ path: path.slice(1).join('/') }),
    serverTimestamp: () => ({ seconds: 5, nanoseconds: 6 }),
    setDoc: async (ref: Ref, data: Data) => {
      if (ref.path.includes('snapshot')) return
      await relay.gate
      if (relay.createFails) throw new Error('refused')
      relay.docs.set(ref.path, data)
    },
    updateDoc: async (ref: Ref, data: Data) => {
      const old = relay.docs.get(ref.path)
      if (!old) throw Object.assign(new Error('missing'), { code: 'not-found' })
      relay.docs.set(ref.path, { ...old, ...data })
    },
    deleteDoc: async () => {},
    getDocFromServer: async (ref: Ref) => {
      if (relay.readFails) throw new Error('offline')
      return snapOf(relay.docs.get(ref.path))
    },
    onSnapshot: (ref: Ref, next: (s: unknown) => void, fail: (e: unknown) => void) => {
      relay.next.set(ref.path, next)
      relay.fail.set(ref.path, fail)
      return () => { relay.next.delete(ref.path) }
    },
  }
})
vi.mock('firebase/functions', () => ({
  httpsCallable: () => async ({ sessionId }: { sessionId: string }) => { relay.docs.delete(`anonymous_sessions/${sessionId}`) },
}))
vi.mock('@/shared/firebase/config', () => ({
  db: { __fake: true }, functionsInstance: { __fake: true }, isFirebaseAvailable: true, auth: null,
}))

import { renderHook, act, cleanup } from '@testing-library/react'
import { syncBus } from '@/shared/firebase/sync-bus'
import { useProjectStore } from '@/shared/state/project-store'
import { useAiConnectivity, type StartOutcome } from './useAiConnectivity'
import { AI_CONSENT_KEY, AI_SESSION_CREATED_KEY, AI_SESSION_ID_KEY, HEARTBEAT_INTERVAL_MS, START_LIMIT_MS } from '../constants'

const T = '2026-01-01T00:00:00.000Z'
const CREATED = { seconds: 100, nanoseconds: 7 }
const NOON = new Date(2026, 11, 22, 12, 0, 0).getTime()

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(NOON)
  vi.spyOn(console, 'error').mockImplementation(() => {})
  relay.docs.clear()
  relay.next.clear()
  Object.assign(relay, { gate: null, readFails: false, createFails: false })
  localStorage.clear()
  useProjectStore.setState({ projects: [{ id: 'p1', name: 'P', unitOfMeasure: 'pts', createdAt: T, updatedAt: T }], sprints: [], viewingProjectId: 'p1' })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  localStorage.clear()
})

type View = { result: { current: ReturnType<typeof useAiConnectivity> } }
const flush = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
const mount = async () => { const view = renderHook(() => useAiConnectivity()); await flush(); return view }
const start = async (view: View, onSlow?: () => void) => {
  let outcome!: StartOutcome
  await act(async () => { outcome = await view.result.current.startSession(false, onSlow) })
  return outcome
}
const path = () => `anonymous_sessions/${localStorage.getItem(AI_SESSION_ID_KEY)}`
/** The relay changes the session document, and the listener hears of it. */
const change = (data: Data) => act(async () => {
  relay.docs.set(path(), { ...relay.docs.get(path()), ...data })
  relay.next.get(path())!({ data: () => relay.docs.get(path()) })
})
const used = (view: View) => view.result.current.sessionState.codeUsed
/** A session of this browser's, stored from an earlier page. */
function storeSession(data: Data = {}) {
  localStorage.setItem(AI_SESSION_ID_KEY, 'old')
  localStorage.setItem(AI_SESSION_CREATED_KEY, JSON.stringify({ id: 'old', ...CREATED }))
  localStorage.setItem(AI_CONSENT_KEY, JSON.stringify({ version: 2, date: T, read: false }))
  relay.docs.set('anonymous_sessions/old', { createdAt: CREATED, consentRead: false, ...data })
}

describe('codeUsed', () => {
  it('a new session: null until a pairing, then this browser’s clock; the next pairing gives the new time', async () => {
    const view = await mount()
    await start(view)
    await change({})
    expect(used(view)).toBeNull()
    vi.setSystemTime(NOON + 60_000)
    await change({ tokenHash: 'a' })
    expect(used(view)).toBe(NOON + 60_000)
    vi.setSystemTime(NOON + 120_000)
    await change({ tokenHash: 'b', prevTokenHash: 'a' })
    expect(used(view)).toBe(NOON + 120_000)
  })

  it('a heartbeat, the assistant’s own activity and a Read Mode change leave it as it is', async () => {
    const view = await mount()
    await start(view)
    await change({ tokenHash: 'a' })
    vi.setSystemTime(NOON + 5_000)
    await flush(HEARTBEAT_INTERVAL_MS + 100)
    await change({ aiLastSeenAt: { toDate: () => new Date() } })
    expect(view.result.current.sessionState.aiConnected).toBe(true)
    for (const read of [true, false]) await act(async () => { await view.result.current.changePermissions(read) })
    await change({ consentRead: false })
    expect(used(view)).toBe(NOON)
  })

  it('a resume on page load: \'unknown\' when the document already has a pairing, null when not; then a new one has its time', async () => {
    storeSession({ tokenHash: 'a' })
    const view = await mount()
    await change({})
    expect([view.result.current.sessionState.sessionActive, used(view)]).toEqual([true, 'unknown'])
    await change({ tokenHash: 'b' })
    expect(used(view)).toBe(NOON)
    cleanup()
    storeSession()
    const other = await mount()
    await change({})
    expect([other.result.current.sessionState.sessionActive, used(other)]).toEqual([true, null])
  })

  it('a resume by a press: \'unknown\' too', async () => {
    const view = await mount()
    storeSession({ tokenHash: 'a' })
    expect(await start(view)).toBe('started')
    await change({})
    expect([localStorage.getItem(AI_SESSION_ID_KEY), used(view)]).toEqual(['old', 'unknown'])
  })

  it.each([
    ['Disconnect', (view: View) => act(async () => { await view.result.current.stopSession() })],
    ['sign-out', async () => { act(() => syncBus.emit({ type: 'ai:session-teardown', reason: 'signout' })); await flush() }],
    ['the session gone from the server', async () => { await act(async () => { relay.next.get(path())!({ data: () => undefined }) }) }],
    ['the session replaced', async () => { await change({ createdAt: { seconds: 1, nanoseconds: 1 } }); await flush() }],
    ['the listener refused', async () => { await act(async () => { relay.fail.get(path())!(new Error('denied')) }) }],
    ['a heartbeat that finds no session', async () => { relay.docs.clear(); await flush(HEARTBEAT_INTERVAL_MS + 100) }],
  ] as const)('%s clears it', async (_how, end) => {
    const view = await mount()
    await start(view)
    await change({ tokenHash: 'a' })
    expect(used(view)).toBe(NOON)
    await end(view)
    expect([view.result.current.sessionState.sessionActive, used(view)]).toEqual([false, null])
  })

  it('a new session after Disconnect starts with none, whatever the last one held', async () => {
    const view = await mount()
    await start(view)
    await change({ tokenHash: 'a' })
    await act(async () => { await view.result.current.stopSession() })
    await start(view)
    expect(used(view)).toBeNull()
    await change({ tokenHash: 'a' })
    expect(used(view)).toBe(NOON)
  })

  it('the pairing value itself reaches neither the state, the storage nor the console', async () => {
    const view = await mount()
    const log = vi.spyOn(console, 'log')
    await start(view)
    await change({ tokenHash: 'needle-hash' })
    const seen = JSON.stringify([view.result.current.sessionState, { ...localStorage }, { ...sessionStorage }, log.mock.calls, vi.mocked(console.error).mock.calls])
    expect([seen.includes('needle-hash'), seen.includes(localStorage.getItem(AI_SESSION_ID_KEY)!)]).toEqual([false, true])
  })
})

describe('what a start came to', () => {
  const hold = () => { let open!: () => void; relay.gate = new Promise((r) => { open = r }); return open }

  it('failed: the stored session cannot be read, or the new one is refused', async () => {
    const view = await mount()
    relay.createFails = true
    expect(await start(view)).toBe('failed')
    relay.createFails = false
    storeSession()
    relay.readFails = true
    expect(await start(view)).toBe('failed')
  })

  it('a second press in the time limit is \'starting\'; past it, the limit is reported once and a press is \'failed\'; the start goes on', async () => {
    const view = await mount()
    const open = hold()
    const onSlow = vi.fn(), second = vi.fn()
    let first!: Promise<StartOutcome>
    act(() => { first = view.result.current.startSession(false, onSlow) })
    await flush(START_LIMIT_MS - 1)
    expect([onSlow.mock.calls.length, await start(view, second)]).toEqual([0, 'starting'])
    await flush(1)
    expect([onSlow.mock.calls.length, await start(view, second)]).toEqual([1, 'failed'])
    await flush(START_LIMIT_MS * 3)
    await act(async () => { open() })
    expect([await first, onSlow.mock.calls.length, second.mock.calls.length, view.result.current.sessionState.sessionActive]).toEqual(['started', 1, 0, true])
  })

  it('the limit is 10 s, and a start that settles in time never reports it', async () => {
    expect(START_LIMIT_MS).toBe(10_000)
    const view = await mount()
    const onSlow = vi.fn()
    expect(await start(view, onSlow)).toBe('started')
    await flush(START_LIMIT_MS * 2)
    expect(onSlow).not.toHaveBeenCalled()
  })

  it.each([['lands', false], ['is refused', true]])('stopped by a sign-out, not failed, when the create then %s; the limit stays silent; a press while it still waits is \'failed\'', async (_n, refused) => {
    const view = await mount()
    const open = hold()
    const onSlow = vi.fn()
    let first!: Promise<StartOutcome>
    act(() => { first = view.result.current.startSession(false, onSlow) })
    await flush() // the create is sent, and waits
    act(() => syncBus.emit({ type: 'ai:session-teardown', reason: 'signout' }))
    await flush(START_LIMIT_MS + 1)
    expect([onSlow.mock.calls.length, await start(view)]).toEqual([0, 'failed'])
    relay.createFails = refused
    await act(async () => { open() })
    expect([await first, view.result.current.sessionState.sessionActive]).toEqual(['stopped', false])
  })
})
