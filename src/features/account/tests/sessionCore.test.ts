// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// The session core (BUILD-SPEC §8): the end signal, the lock that ends with its session, the write registry.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { SESSION_ENDED, currentSessionEnd, endSession, sessionGeneration, untilSessionEnds } from '../lib/sessionEnd'
import { withAccountLock, withSessionLock, lockFallbackKey, FALLBACK_LOCK_TIMEOUT_MS } from '../lib/lock'
import {
  addFlusher, addPendingPeek, flush, holdableIds, outstanding, reset, trackWrite, unholdable, waiting,
} from '../lib/writeRegistry'
import { forgetTouched, markTouched, touchedIds } from '../lib/touched'
import { registerSyncStop, stopSync } from '../lib/syncStop'
import { accountLoadOf, awaitsAccount, importsReady } from '../lib/session-store'

const deferred = <T = void>() => {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

beforeEach(() => {
  localStorage.clear()
  reset()
  vi.spyOn(console, 'info').mockImplementation(() => {})
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('sessionEnd', () => {
  it('endSession raises the generation and resolves the current end, and only that one', async () => {
    const g = sessionGeneration()
    const end = currentSessionEnd()
    endSession()
    expect(sessionGeneration()).toBe(g + 1)
    await expect(end).resolves.toBeUndefined()
    const next = currentSessionEnd()
    let nextDone = false
    void next.then(() => { nextDone = true })
    await Promise.resolve()
    expect(nextDone).toBe(false)
  })

  it('untilSessionEnds gives the value, or SESSION_ENDED when the session ends first', async () => {
    await expect(untilSessionEnds(Promise.resolve(7), currentSessionEnd())).resolves.toBe(7)
    const never = new Promise<number>(() => {})
    const r = untilSessionEnds(never, currentSessionEnd())
    endSession()
    await expect(r).resolves.toBe(SESSION_ENDED)
  })
})

describe('lock', () => {
  it('the fallback lock serialises two holders of one account', async () => {
    const order: string[] = []
    const gate = deferred()
    const a = withAccountLock('u1', async () => { order.push('a-in'); await gate.promise; order.push('a-out') })
    const b = withAccountLock('u1', async () => { order.push('b-in') })
    await new Promise((r) => setTimeout(r, 20))
    expect(order).toEqual(['a-in'])
    expect(localStorage.getItem(lockFallbackKey('u1'))).not.toBeNull()
    gate.resolve()
    await a
    await b
    expect(order).toEqual(['a-in', 'a-out', 'b-in'])
    expect(localStorage.getItem(lockFallbackKey('u1'))).toBeNull()
  })

  it('a fallback key older than the timeout counts as free', async () => {
    localStorage.setItem(lockFallbackKey('u1'), JSON.stringify({ ts: Date.now() - FALLBACK_LOCK_TIMEOUT_MS - 1 }))
    await expect(withAccountLock('u1', () => 'ran')).resolves.toBe('ran')
  })

  it('a locked step waiting on the network ends when its session ends, and releases the lock (K3)', async () => {
    const step = withSessionLock('u2', () => new Promise<string>(() => {}))
    await new Promise((r) => setTimeout(r, 5))
    expect(localStorage.getItem(lockFallbackKey('u2'))).not.toBeNull()
    endSession()
    await expect(step).resolves.toBe(SESSION_ENDED)
    expect(localStorage.getItem(lockFallbackKey('u2'))).toBeNull()
    // The next session's step gets the lock.
    await expect(withSessionLock('u2', async () => 'next')).resolves.toBe('next')
  })

  it('uses Web Locks when the browser has them', async () => {
    const request = vi.fn(async (_name: string, cb: () => unknown) => cb())
    vi.stubGlobal('navigator', { ...navigator, locks: { request } })
    await expect(withAccountLock('u3', () => 5)).resolves.toBe(5)
    expect(request).toHaveBeenCalledWith('spert-forecaster:account:u3', expect.any(Function))
    expect(localStorage.getItem(lockFallbackKey('u3'))).toBeNull()
    vi.unstubAllGlobals()
  })
})

describe('writeRegistry', () => {
  it('returns the same promise; a resolved write leaves, a failed one stays until a later write of its project', async () => {
    const ok = Promise.resolve('x')
    expect(trackWrite({ kind: 'project', projectId: 'p1' }, ok)).toBe(ok)
    await ok
    await Promise.resolve()
    expect(outstanding()).toHaveLength(0)
    const bad = Promise.reject(new Error('nope'))
    void trackWrite({ kind: 'project', projectId: 'p1' }, bad).catch(() => {})
    await Promise.resolve(); await Promise.resolve()
    expect(outstanding().map((e) => e.state)).toEqual(['failed'])
    await trackWrite({ kind: 'create', projectId: 'p1' }, Promise.resolve())
    await Promise.resolve()
    expect(outstanding()).toHaveLength(0)
  })

  it('a failed delete or settings write is never superseded', async () => {
    void trackWrite({ kind: 'delete', projectId: 'p1' }, Promise.reject(new Error('x'))).catch(() => {})
    void trackWrite({ kind: 'settings' }, Promise.reject(new Error('x'))).catch(() => {})
    await Promise.resolve(); await Promise.resolve()
    await trackWrite({ kind: 'project', projectId: 'p1' }, Promise.resolve())
    await Promise.resolve()
    expect(outstanding().map((e) => e.kind).sort()).toEqual(['delete', 'settings'])
  })

  it('only project and create writes are holdable; a move never is (I7)', () => {
    const never = new Promise(() => {})
    trackWrite({ kind: 'project', projectId: 'a' }, never)
    trackWrite({ kind: 'create', projectId: 'b' }, never)
    trackWrite({ kind: 'move', projectId: 'c' }, never)
    trackWrite({ kind: 'delete', projectId: 'd' }, never)
    trackWrite({ kind: 'prefs' }, never)
    expect(holdableIds(outstanding()).sort()).toEqual(['a', 'b'])
    expect(unholdable(outstanding()).map((e) => e.kind).sort()).toEqual(['delete', 'move', 'prefs'])
  })

  it('flush runs the flushers, waits up to its bound, and reports failed and unsettled writes', async () => {
    vi.useFakeTimers()
    const late = deferred()
    const flusher = vi.fn(() => { trackWrite({ kind: 'project', projectId: 'p9' }, late.promise) })
    addFlusher(flusher)
    void trackWrite({ kind: 'settings' }, Promise.reject(new Error('refused'))).catch(() => {})
    const result = flush(5000)
    await vi.advanceTimersByTimeAsync(5000)
    const r = await result
    expect(flusher).toHaveBeenCalledOnce()
    expect(r.failed.map((e) => e.kind)).toEqual(['settings'])
    expect(r.unsettled.map((e) => e.projectId)).toEqual(['p9'])
  })

  it('peeks name the waiting writes without sending them; reset forgets everything', () => {
    addPendingPeek(() => ({ projectIds: ['w1'], other: false }))
    addPendingPeek(() => ({ projectIds: ['w1', 'w2'], other: true }))
    expect(waiting()).toEqual({ projectIds: ['w1', 'w2'], other: true })
    expect(holdableIds([], waiting()).sort()).toEqual(['w1', 'w2'])
    trackWrite({ kind: 'project', projectId: 'p' }, new Promise(() => {}))
    reset()
    expect(outstanding()).toHaveLength(0)
    expect(waiting()).toEqual({ projectIds: [], other: false })
  })

  it('a write of an earlier session that settles after reset changes nothing', async () => {
    const d = deferred()
    trackWrite({ kind: 'project', projectId: 'old' }, d.promise)
    reset()
    trackWrite({ kind: 'project', projectId: 'new' }, new Promise(() => {}))
    d.reject(new Error('late'))
    await Promise.resolve(); await Promise.resolve()
    expect(outstanding().map((e) => [e.projectId, e.state])).toEqual([['new', 'pending']])
  })
})

describe('touched, syncStop, session predicates', () => {
  it('touched is forgotten at once', () => {
    markTouched('p1')
    expect(touchedIds().has('p1')).toBe(true)
    forgetTouched()
    expect(touchedIds().size).toBe(0)
  })

  it('stopSync runs the registered teardown once', () => {
    const fn = vi.fn()
    registerSyncStop(fn)
    stopSync()
    stopSync()
    expect(fn).toHaveBeenCalledOnce()
  })

  it('imports are ready only settled signed out, or signed in with the account loaded (F4)', () => {
    expect(importsReady('restoring', 'ready', false)).toBe(false)
    expect(importsReady('signedOut', 'loading', false)).toBe(true)
    expect(importsReady('signedIn', 'loading', false)).toBe(false)
    expect(importsReady('signedIn', 'unreachable', false)).toBe(false)
    expect(importsReady('signedIn', 'ready', false)).toBe(true)
    // FX5: signed out with a stand-in for a held store (or a reset not read back) in memory: no import.
    expect(importsReady('signedOut', 'loading', true)).toBe(false)
    expect(importsReady('signedIn', 'ready', true)).toBe(true)
    expect(awaitsAccount('restoring', 'ready')).toBe(true)
    expect(awaitsAccount('signedIn', 'unreachable')).toBe(true)
    expect(awaitsAccount('signedOut', 'loading')).toBe(false)
  })

  it('accountLoad comes from the first-load flags', () => {
    expect(accountLoadOf({ cloudDataLoaded: true, cloudLoadRetrying: true, cloudLoadError: null })).toBe('ready')
    expect(accountLoadOf({ cloudDataLoaded: false, cloudLoadRetrying: true, cloudLoadError: null })).toBe('unreachable')
    expect(accountLoadOf({ cloudDataLoaded: false, cloudLoadRetrying: false, cloudLoadError: { code: 'x' } })).toBe('unreachable')
    expect(accountLoadOf({ cloudDataLoaded: false, cloudLoadRetrying: false, cloudLoadError: null })).toBe('loading')
  })
})
