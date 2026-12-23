// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// Pressing Connect AI when no session starts (v0.57.0): an app-wide error notice, which replaced a small red
// "Connection failed" beside the button. Until then a second press during a start showed that text although the first
// start succeeded, it then stayed beside the live session, and an offline press showed nothing at all. (Reproduced in
// Chrome on v0.56.2.) The hook's half, what a start came to, is useAiConnectivity.code-used.test.ts's.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, act, within } from '@testing-library/react'

type Start = (read: boolean, onSlow?: () => void) => Promise<string>
const H = vi.hoisted(() => ({ live: false, startSession: vi.fn() }))
vi.mock('@/shared/firebase/config', () => ({ db: { __fake: true }, functionsInstance: { __fake: true }, isFirebaseAvailable: true, auth: null }))
vi.mock('@/shared/firebase/callables', () => ({ callGeneratePairingCode: async () => ({ code: 'ABCD-1234' }) }))
vi.mock('../hooks/useAiConnectivity', () => ({
  useAiConnectivity: () => ({
    sessionState: { sessionActive: H.live, aiConnected: false, consentRead: true, sessionId: H.live ? 's1' : null, codeUsed: null },
    startSession: H.startSession,
    stopSession: vi.fn(async () => {}),
    changePermissions: vi.fn(async () => true),
  }),
}))

import { ConnectAiPlaces } from './connect-ai.testkit'
import { useProjectStore } from '@/shared/state/project-store'
import { useSettingsStore } from '@/shared/state/settings-store'
import { AI_CONSENT_KEY, AI_CONSENT_VERSION } from '../constants'

const T = '2026-01-01T00:00:00.000Z'
const FAILED = "Connect AI couldn't start. Check your internet connection, then press Connect AI to try again."
const OFFLINE = "You're offline, so Connect AI couldn't start. When you're back online, press Connect AI to try again."
const ELSEWHERE = 'Connect AI is already running in another tab of this browser. Press Connect AI again in a moment, or use that tab.'
const PATHS = ['consent on record', 'the consent window'] as const

beforeEach(() => {
  H.live = false
  H.startSession.mockReset().mockResolvedValue('started')
  localStorage.removeItem(AI_CONSENT_KEY)
  useProjectStore.setState({ projects: [{ id: 'p0', name: 'P', unitOfMeasure: 'pts', createdAt: T, updatedAt: T }], sprints: [], viewingProjectId: 'p0' })
  useSettingsStore.setState({ projectPrefs: {} })
})
afterEach(() => { cleanup(); vi.restoreAllMocks() })

const control = () => document.querySelector<HTMLButtonElement>('button.sf-tab')!
const notice = () => screen.queryByRole('alert')
const words = () => notice()?.querySelector('p')?.textContent ?? null
const consent = () => screen.queryByRole('dialog', { name: 'Connect an AI assistant' })
const panel = () => screen.queryByRole('dialog', { name: 'Connect AI' })
const click = (el: Element) => act(async () => { fireEvent.click(el) })
const online = (value: boolean) => vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(value)

/** A start held open: `settle` ends it, `slow` says its time limit has passed. */
function holdStart() {
  let end!: (outcome: string) => void
  let onSlow: (() => void) | undefined
  H.startSession.mockImplementationOnce(((_read, slow) => { onSlow = slow; return new Promise((r) => { end = r }) }) as Start)
  return { settle: (outcome: string) => act(async () => { end(outcome) }), slow: () => act(async () => { onSlow!() }) }
}

/** Mounts, and returns the press that starts a session on that path: Connect AI itself, or Connect in the window. */
async function arrange(path: (typeof PATHS)[number]) {
  if (path === 'consent on record') localStorage.setItem(AI_CONSENT_KEY, JSON.stringify({ version: AI_CONSENT_VERSION, date: T, read: true }))
  const view = render(<ConnectAiPlaces />)
  if (path === 'consent on record') return { ...view, start: () => click(control()) }
  await click(control())
  return { ...view, start: () => click(within(consent()!).getByRole('button', { name: 'Connect' })) }
}

describe.each(PATHS)('a start by %s', (path) => {
  it.each([
    ['fails', FAILED, () => H.startSession.mockResolvedValue('failed')],
    ['finds the session in another tab', ELSEWHERE, () => H.startSession.mockResolvedValue('elsewhere')],
    ['throws', FAILED, () => { vi.spyOn(console, 'error').mockImplementation(() => {}); H.startSession.mockRejectedValue(new Error('storage')) }],
  ])('that %s: the error notice, with no window open, and focus on Connect AI', async (_how, said, fail) => {
    fail()
    const { start } = await arrange(path)
    control().focus()
    await start()
    expect([words(), notice()!.className, consent(), panel()]).toEqual([said, 'sf-notice sf-notice--error', null, null])
    expect([...notice()!.querySelectorAll('button')].map((b) => [b.textContent, b.className, b.type])).toEqual([['Dismiss', 'sf-notice-dismiss', 'button']])
    expect(document.activeElement).toBe(control())
  })

  it('offline: says so at once, starts nothing, and closes the consent window', async () => {
    online(false)
    const { start } = await arrange(path)
    await start()
    expect([words(), H.startSession.mock.calls.length, consent(), panel()]).toEqual([OFFLINE, 0, null, null])
  })

  it('pressed twice: the second press is no failure, and the panel opens once the first start succeeds', async () => {
    const first = holdStart()
    const { start } = await arrange(path)
    await start()
    H.startSession.mockResolvedValueOnce('starting')
    await start()
    expect([H.startSession.mock.calls.length, notice(), panel(), consent() !== null]).toEqual([2, null, null, path === 'the consent window'])
    await first.settle('started')
    expect([notice(), consent(), panel() !== null]).toEqual([null, null, true])
  })

  it('stopped by a sign-out: no notice and no window', async () => {
    const first = holdStart()
    const { start } = await arrange(path)
    await start()
    await first.settle('stopped')
    expect([notice(), consent(), panel()]).toEqual([null, null, null])
  })

  it('past the time limit: the notice, with no window; every press shows it again; a late success clears it and opens nothing', async () => {
    const first = holdStart()
    const { start } = await arrange(path)
    await start()
    expect(notice()).toBeNull()
    await first.slow()
    expect([words(), consent(), panel()]).toEqual([FAILED, null, null])
    // The consent is on record by now (the hook writes it before the server is asked).
    localStorage.setItem(AI_CONSENT_KEY, JSON.stringify({ version: AI_CONSENT_VERSION, date: T, read: true }))
    H.startSession.mockResolvedValue('failed')
    for (const _ of [1, 2]) {
      const before = notice()
      await click(control())
      // A new element: screen readers hear it again.
      expect([words(), notice() === before]).toEqual([FAILED, false])
    }
    await first.settle('started')
    expect([notice(), panel(), consent()]).toEqual([null, null, null])
  })
})

it('a start that fails after its time limit has been told once: a dismissed notice stays away', async () => {
  const first = holdStart()
  const { start } = await arrange('consent on record')
  await start()
  await first.slow()
  await click(screen.getByRole('button', { name: 'Dismiss' }))
  expect(notice()).toBeNull()
  await first.settle('failed')
  expect(notice()).toBeNull()
})

describe('what clears the notice', () => {
  const fail = async () => {
    H.startSession.mockResolvedValueOnce('failed')
    const { start } = await arrange('consent on record')
    await start()
    expect(words()).toBe(FAILED)
    return start
  }

  it('Dismiss', async () => {
    await fail()
    await click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(notice()).toBeNull()
  })

  it('the next press, before that start is settled', async () => {
    const start = await fail()
    const next = holdStart()
    await start()
    expect(notice()).toBeNull()
    await next.settle('started')
    expect([notice(), panel() !== null]).toEqual([null, true])
  })

  it('not time alone', async () => {
    vi.useFakeTimers()
    try {
      await fail()
      await act(async () => { await vi.advanceTimersByTimeAsync(3_600_000) })
      expect(words()).toBe(FAILED)
    } finally {
      vi.useRealTimers()
    }
  })
})

it('offline with a live session: the panel opens as usual, no notice', async () => {
  H.live = true
  online(false)
  const { start } = await arrange('consent on record')
  await start()
  expect([notice(), panel() !== null]).toEqual([null, true])
})
