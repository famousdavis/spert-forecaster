// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// The browser's half of "which tab holds this session". How the tabs use it is
// useAiConnectivity.two-tabs.test.ts's. jsdom has no navigator.locks.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { holdSession, isSessionHeld } from './ai-session-lock'

const NAME = 'spert-forecaster-ai:s1'
const install = (value: unknown) => Object.defineProperty(navigator, 'locks', { configurable: true, value })

afterEach(() => {
  Reflect.deleteProperty(navigator, 'locks')
  vi.restoreAllMocks()
})

describe('holdSession', () => {
  it('asks for a shared lock named for the session, waits for the grant, and keeps it until let go', async () => {
    const seen: string[] = []
    let grant!: () => void
    const request = vi.fn(async (_name: string, _options: unknown, held: () => Promise<void>) => {
      await new Promise<void>((resolve) => { grant = resolve })
      await held()
      seen.push('released')
    })
    install({ request, query: vi.fn() })
    const holding = holdSession('s1').then((letGo) => { seen.push('held'); return letGo })
    await Promise.resolve()
    expect([request.mock.calls[0].slice(0, 2), seen]).toEqual([[NAME, { mode: 'shared' }], []])
    grant()
    const letGo = await holding
    expect(seen).toEqual(['held'])
    await letGo()
    expect(seen).toEqual(['held', 'released'])
  })

  it.each([
    ['there are no Web Locks', undefined],
    ['the request is refused', { request: async () => { throw new Error('refused') }, query: vi.fn() }],
  ])('goes on without a lock when %s', async (_name, locks) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    install(locks)
    await expect((await holdSession('s1'))()).resolves.toBeUndefined()
  })
})

describe('isSessionHeld', () => {
  const answer = (query: () => Promise<unknown>) => { install({ request: vi.fn(), query }); return isSessionHeld('s1') }

  it('is true only when that session is in the held list', async () => {
    expect(await answer(async () => ({ held: [{ name: 'other' }, { name: NAME }], pending: [] }))).toBe(true)
    expect(await answer(async () => ({ held: [{ name: 'spert-forecaster-ai:s2' }], pending: [] }))).toBe(false)
    expect(await answer(async () => ({ held: [], pending: [{ name: NAME }] }))).toBe(false)
    expect(await answer(async () => ({}))).toBe(false)
  })

  it('is false when the browser cannot say', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await answer(async () => { throw new Error('no answer') })).toBe(false)
    Reflect.deleteProperty(navigator, 'locks')
    expect(await isSessionHeld('s1')).toBe(false)
  })
})
