// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// The bounded, failure-aware server side of the Connect AI teardown. Proves it
// calls teardownAiSession with the session id, that a failed/offline/hung call
// parks a retry marker (the state AiTeardownBanner reads) rather than logging to
// the console only, that a deleteDoc that never resolves cannot hang sign-out,
// and that a success only clears the marker of the session actually ended.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

const hoisted = vi.hoisted(() => ({
  callable: vi.fn((_arg?: unknown) => Promise.resolve({ data: { success: true } })),
  httpsCallable: vi.fn(),
  deleteDoc: vi.fn((_ref?: unknown) => Promise.resolve()),
}))

vi.mock('@/shared/firebase/config', () => ({
  db: { __fake: 'db' },
  functionsInstance: { __fake: 'fns' },
  isFirebaseAvailable: true,
}))

vi.mock('firebase/firestore', () => ({
  doc: (_db: unknown, ...segs: string[]) => ({ path: segs.join('/') }),
  deleteDoc: hoisted.deleteDoc,
}))

vi.mock('firebase/functions', () => ({
  httpsCallable: hoisted.httpsCallable,
}))

import {
  endServerSession,
  retryPendingAiTeardown,
  getPendingAiTeardownSessionId,
  clearPendingAiTeardown,
  isAiTeardownPending,
  AI_TEARDOWN_CHANGED_EVENT,
} from './ai-session-teardown'
import { AI_ENDING_KEY, AI_TEARDOWN_PENDING_KEY } from '../constants'

const SID = '123e4567-e89b-42d3-a456-426614174000'

function setOnline(value: boolean) {
  Object.defineProperty(navigator, 'onLine', { configurable: true, value })
}

/** What is stored: sessions with no answer yet, and sessions parked for a retry. */
const left = () => [localStorage.getItem(AI_ENDING_KEY), localStorage.getItem(AI_TEARDOWN_PENDING_KEY)]

beforeEach(() => {
  localStorage.clear()
  hoisted.callable.mockReset().mockResolvedValue({ data: { success: true } })
  hoisted.httpsCallable.mockReset().mockReturnValue(hoisted.callable)
  hoisted.deleteDoc.mockReset().mockResolvedValue(undefined)
  setOnline(true)
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  setOnline(true)
})

describe('endServerSession', () => {
  it('calls teardownAiSession with the session id and deletes the snapshot', async () => {
    const ok = await endServerSession(SID)

    expect(ok).toBe(true)
    expect(hoisted.httpsCallable).toHaveBeenCalledWith({ __fake: 'fns' }, 'teardownAiSession')
    expect(hoisted.callable).toHaveBeenCalledWith({ sessionId: SID })
    expect(hoisted.deleteDoc.mock.calls[0]?.[0]).toEqual({
      path: `anonymous_sessions/${SID}/snapshot/current`,
    })
    expect(getPendingAiTeardownSessionId()).toBeNull()
  })

  it('parks a retry marker when the server call fails', async () => {
    hoisted.callable.mockRejectedValue(new Error('unavailable'))
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})

    const ok = await endServerSession(SID)

    expect(ok).toBe(false)
    expect(getPendingAiTeardownSessionId()).toBe(SID)
    // Disconnect calls this too, so the log names neither action (v0.50.7; known-bad:
    // "[AI] Sign-out could not reach the server…").
    expect(logged.mock.calls.map((c) => String(c[0]).slice(0, 53)))
      .toEqual(['[AI] Could not reach the server to end the AI session'])
    logged.mockRestore()
  })

  it('fails fast and parks a marker when offline (no server call)', async () => {
    setOnline(false)

    const ok = await endServerSession(SID)

    expect(ok).toBe(false)
    expect(hoisted.httpsCallable).not.toHaveBeenCalled()
    expect(hoisted.deleteDoc).not.toHaveBeenCalled()
    expect(getPendingAiTeardownSessionId()).toBe(SID)
  })

  it('does not wait for the snapshot delete: one that never resolves holds nothing up', async () => {
    hoisted.deleteDoc.mockReturnValue(new Promise<void>(() => { /* never resolves */ }))

    expect(await endServerSession(SID)).toBe(true)
    expect(hoisted.callable).toHaveBeenCalledWith({ sessionId: SID })
    expect(left()).toEqual([null, null])
  })

  it.each([
    ['is refused', () => Promise.reject(new Error('permission-denied'))],
    ['cannot even be asked for (the instance has ended)', () => { throw new Error('The client has already been terminated.') }],
  ])('a snapshot delete that %s does not stop the server call, and is handled', async (_how, fail) => {
    const unhandled = vi.fn()
    process.on('unhandledRejection', unhandled)
    hoisted.deleteDoc.mockImplementation(fail)

    expect(await endServerSession(SID)).toBe(true)
    await new Promise((r) => setTimeout(r, 0))
    process.off('unhandledRejection', unhandled)

    expect([hoisted.deleteDoc.mock.calls.length, hoisted.callable.mock.calls.length, unhandled.mock.calls.length]).toEqual([1, 1, 0])
    expect(left()).toEqual([null, null])
  })

  it('does not hang when the server never answers; parks the marker at the timeout', async () => {
    vi.useFakeTimers()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    hoisted.callable.mockReturnValue(new Promise(() => { /* never resolves */ }))

    const p = endServerSession(SID)
    await vi.advanceTimersByTimeAsync(9_999)
    expect(left()).toEqual([SID, null])
    await vi.advanceTimersByTimeAsync(1)

    expect(await p).toBe(false)
    expect(left()).toEqual([null, SID])
  })

  it('on success clears ONLY the marker of the session it ended, not another session\'s', async () => {
    // A different session's failed teardown is parked.
    localStorage.setItem(AI_TEARDOWN_PENDING_KEY, 'other-session')

    const ok = await endServerSession(SID)

    expect(ok).toBe(true)
    // The other session's pending retry must survive.
    expect(getPendingAiTeardownSessionId()).toBe('other-session')
  })
})

describe('two requests to end one session: one success settles it', () => {
  /** Two requests under way, each settled by hand. */
  function two() {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const settle: { ok: () => void; fail: () => void }[] = []
    hoisted.callable.mockImplementation(() => new Promise((resolve, reject) => {
      settle.push({ ok: () => resolve({ data: { success: true } }), fail: () => reject(new Error('unavailable')) })
    }))
    const changed = vi.fn()
    window.addEventListener(AI_TEARDOWN_CHANGED_EVENT, changed)
    return { settle, changed, done: () => window.removeEventListener(AI_TEARDOWN_CHANGED_EVENT, changed) }
  }

  it.each([
    ['a second ending', () => endServerSession(SID)],
    ['a retry', () => retryPendingAiTeardown()],
  ])('success, then the failure of %s: nothing is parked and no notice is asked for', async (_what, second) => {
    const { settle, changed, done } = two()
    const calls = [endServerSession(SID), second()]
    settle[0].ok()
    expect(await calls[0]).toBe(true)
    settle[1].fail()
    expect(await calls[1]).toBe(false)
    done()
    expect([left(), changed.mock.calls.length]).toEqual([[null, null], 0])
  })

  it.each([
    ['a second ending', () => endServerSession(SID)],
    ['a retry', () => retryPendingAiTeardown()],
  ])('failure, then the success of %s: parked until then, and not after', async (_what, second) => {
    const { settle, changed, done } = two()
    const calls = [endServerSession(SID), second()]
    settle[0].fail()
    await calls[0]
    expect([left(), changed.mock.calls.length]).toEqual([[null, SID], 1])
    settle[1].ok()
    expect(await calls[1]).toBe(true)
    done()
    expect([left(), changed.mock.calls.length]).toEqual([[null, null], 2])
  })
})

describe('two tabs ending their sessions at once', () => {
  const OTHER = '99999999-e89b-42d3-a456-426614174000'
  /** Another tab: its own instance of the module, over the same storage. */
  async function otherTab() {
    vi.resetModules()
    return import('./ai-session-teardown')
  }

  it('each keeps the other\'s id, whichever is answered first', async () => {
    const settle: Record<string, () => void> = {}
    hoisted.callable.mockImplementation((arg) => new Promise((resolve) => {
      settle[(arg as { sessionId: string }).sessionId] = () => resolve({ data: { success: true } })
    }))
    const tab2 = await otherTab()
    const calls = [endServerSession(SID), tab2.endServerSession(OTHER)]
    expect(left()).toEqual([`${SID},${OTHER}`, null])
    settle[OTHER]()
    await calls[1]
    expect(left()).toEqual([SID, null])
    settle[SID]()
    await calls[0]
    expect(left()).toEqual([null, null])
  })

  it('and when both fail in the same moment, both are parked', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    hoisted.callable.mockRejectedValue(new Error('unavailable'))
    const tab2 = await otherTab()
    await Promise.all([endServerSession(SID), tab2.endServerSession(OTHER)])
    expect(left()).toEqual([null, `${SID},${OTHER}`])
  })

  it('what is stored is the session ids and nothing more', () => {
    hoisted.callable.mockReturnValue(new Promise(() => {}))
    const setItem = vi.spyOn(Storage.prototype, 'setItem')
    void endServerSession(SID)
    void endServerSession(OTHER)
    expect(setItem.mock.calls).toEqual([[AI_ENDING_KEY, SID], [AI_ENDING_KEY, `${SID},${OTHER}`]])
  })
})

describe('an id noted by a page that closed before the answer', () => {
  beforeEach(() => {
    localStorage.setItem(AI_ENDING_KEY, `${SID},other`)
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it('is ended by the next retry', async () => {
    expect(await retryPendingAiTeardown()).toBe(true)
    expect(left()).toEqual([null, null])
  })

  it('is parked when the retry fails, or cannot be made', async () => {
    hoisted.callable.mockImplementation((arg) =>
      (arg as { sessionId: string }).sessionId === SID ? Promise.reject(new Error('invalid-argument')) : Promise.resolve({ data: { success: true } }))
    expect(await retryPendingAiTeardown()).toBe(false)
    expect(left()).toEqual([null, SID])

    localStorage.setItem(AI_ENDING_KEY, 'other')
    setOnline(false)
    expect(await retryPendingAiTeardown()).toBe(false)
    expect(left()).toEqual([null, `${SID},other`])
  })

  it('stays noted when it cannot be parked, so the next load still finds it', async () => {
    setOnline(false)
    const setItem = Storage.prototype.setItem
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k: string, v: string) {
      if (k === AI_TEARDOWN_PENDING_KEY) throw new Error('full')
      setItem.call(this, k, v)
    })
    await retryPendingAiTeardown()
    expect(left()).toEqual([`${SID},other`, null])
  })

  it('is left to the caller that is ending it', async () => {
    await retryPendingAiTeardown(SID)
    expect([hoisted.callable.mock.calls, left()]).toEqual([[[{ sessionId: 'other' }]], [SID, null]])
  })
})

describe('several sessions parked at once', () => {
  it('a second failure is parked beside the first, once each', async () => {
    setOnline(false)
    await endServerSession('first')
    await endServerSession(SID)
    await endServerSession(SID)
    expect(localStorage.getItem(AI_TEARDOWN_PENDING_KEY)).toBe(`first,${SID}`)
    expect(isAiTeardownPending(SID)).toBe(true)
  })

  it('a retry ends every one, and keeps only those that still fail', async () => {
    localStorage.setItem(AI_TEARDOWN_PENDING_KEY, `first,${SID},third`)
    hoisted.callable.mockImplementation((arg) =>
      (arg as { sessionId: string }).sessionId === SID ? Promise.reject(new Error('unavailable')) : Promise.resolve({ data: { success: true } }))
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})

    expect(await retryPendingAiTeardown()).toBe(false)

    expect(hoisted.callable.mock.calls.map(([a]) => (a as { sessionId: string }).sessionId)).toEqual(['first', SID, 'third'])
    expect(localStorage.getItem(AI_TEARDOWN_PENDING_KEY)).toBe(SID)
    logged.mockRestore()
  })
})

describe('retryPendingAiTeardown', () => {
  it('clears the marker when the retried call succeeds', async () => {
    localStorage.setItem(AI_TEARDOWN_PENDING_KEY, SID)

    const ok = await retryPendingAiTeardown()

    expect(ok).toBe(true)
    expect(hoisted.callable).toHaveBeenCalledWith({ sessionId: SID })
    expect(getPendingAiTeardownSessionId()).toBeNull()
  })

  it('keeps the marker when the retry still fails', async () => {
    localStorage.setItem(AI_TEARDOWN_PENDING_KEY, SID)
    hoisted.callable.mockRejectedValue(new Error('still offline'))

    const ok = await retryPendingAiTeardown()

    expect(ok).toBe(false)
    expect(getPendingAiTeardownSessionId()).toBe(SID)
  })

  it('is a no-op with nothing pending', async () => {
    const ok = await retryPendingAiTeardown()
    expect(ok).toBe(true)
    expect(hoisted.httpsCallable).not.toHaveBeenCalled()
  })
})

describe('clearPendingAiTeardown', () => {
  it('removes the marker', () => {
    localStorage.setItem(AI_TEARDOWN_PENDING_KEY, SID)
    clearPendingAiTeardown()
    expect(getPendingAiTeardownSessionId()).toBeNull()
  })
})
