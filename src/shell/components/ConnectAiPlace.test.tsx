// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// Connect AI's place (FRAME-CONTRACT §2, §3, §7; v0.57.0), through the real AppShell in a build with Firebase settings:
// in the navigation row, immediately left of Settings, on every tab, the changelog and a 404, in every state; never the
// current item; no longer in the brand row; with its windows and its notice outside the row. TabNavigation's own tests
// render it with no provider and no Firebase, so they cannot see it.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, cleanup, within, act } from '@testing-library/react'

const nav = vi.hoisted(() => ({ pathname: '/' as string | null, push: vi.fn() }))
const H = vi.hoisted(() => ({ live: false, status: 'signedOut', start: vi.fn(async () => 'failed') }))
vi.mock('next/navigation', () => ({
  usePathname: () => nav.pathname,
  useRouter: () => ({ push: nav.push, replace: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(''),
}))
vi.mock('@/shared/firebase/config', () => ({ db: null, functionsInstance: null, isFirebaseAvailable: true, auth: null, app: null, replaceFirestore: vi.fn() }))
vi.mock('@/features/account/lib/session-store', async (orig) => ({ ...(await orig<object>()), useAccountStatus: () => H.status }))
vi.mock('@/shared/firebase/sync-bus', () => ({ syncBus: { emit: vi.fn(), subscribe: () => () => {} } }))
vi.mock('@/features/connect-ai/lib/ai-session-teardown', () => ({
  getPendingAiTeardownSessionId: () => 's0',
  retryPendingAiTeardown: vi.fn(async () => false),
  clearPendingAiTeardown: vi.fn(),
  AI_TEARDOWN_CHANGED_EVENT: 'x',
}))
vi.mock('@/features/connect-ai/hooks/useAiConnectivity', () => ({
  useAiConnectivity: () => ({
    sessionState: { sessionActive: H.live, aiConnected: false, consentRead: true, sessionId: H.live ? 's1' : null, codeUsed: null },
    startSession: H.start,
    stopSession: vi.fn(async () => {}),
    changePermissions: vi.fn(async () => true),
  }),
}))

import { AppShell } from './AppShell'
import { useProjectStore } from '@/shared/state/project-store'
import { AI_CONSENT_KEY, AI_CONSENT_VERSION } from '@/features/connect-ai/constants'

const T = '2026-01-01T00:00:00.000Z'
const seed = () => useProjectStore.setState({ projects: [{ id: 'p1', name: 'Alpha release', unitOfMeasure: 'pts', createdAt: T, updatedAt: T }], viewingProjectId: 'p1' })

beforeEach(() => {
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })
  nav.pathname = '/'
  nav.push.mockReset()
  Object.assign(H, { live: false, status: 'signedOut' })
  localStorage.clear()
  useProjectStore.setState({ projects: [], sprints: [], viewingProjectId: null, cloudDataLoaded: false })
})
afterEach(() => cleanup())

const app = (hook: string) => document.querySelector(`[data-sf="${hook}"]`)!
const text = (e: Element) => e.textContent!.replace(/\s+/g, ' ').trim()
const rightEnd = () => [...app('nav-app').children].map(text)
const inRow = () => app('nav-app').firstElementChild as HTMLButtonElement
const END = ['Settings', 'About', 'Help Center ↗ (opens in a new tab)']

/** What every screen must show. */
function expectPlace(label: string) {
  expect(rightEnd()).toEqual([label, ...END])
  expect([inRow().tagName, inRow().type, inRow().className, inRow().hasAttribute('aria-current')]).toEqual(['BUTTON', 'button', 'sf-tab', false])
  expect([...app('nav-work').children].map(text)).toEqual(['Projects', 'Sprint History', 'Forecast'])
  // Not in the brand row, nor a second one anywhere: only the theme button and the chip are left there.
  expect([...document.querySelectorAll('header button')].filter((b) => /\bAI\b/.test(`${text(b)} ${b.getAttribute('title')}`))).toEqual([])
  expect([...app('utils').children]).toHaveLength(2)
}

describe.each([['idle', false, 'Connect AI'], ['live', true, 'AI']])('%s', (_s, live, label) => {
  beforeEach(() => { seed(); H.live = live })

  it.each(['Projects', 'Sprint History', 'Forecast', 'Settings', 'About'])('immediately left of Settings on %s', (tab) => {
    render(<AppShell />)
    fireEvent.click(within(document.querySelector('nav')!).getByRole('button', { name: tab }))
    expectPlace(label)
    expect([...document.querySelectorAll('nav [aria-current]')].map(text)).toEqual([tab])
  })

  it.each(['/changelog', '/no-such-page'])('and on %s, where no item is current', (pathname) => {
    nav.pathname = pathname
    render(<AppShell><h1>Page</h1></AppShell>)
    expectPlace(label)
    expect(document.querySelectorAll('nav [aria-current]')).toHaveLength(0)
  })
})

it('with no project it keeps its place, unavailable; the shell tells it when the projects are still to come', () => {
  render(<AppShell />)
  expectPlace('Connect AI')
  expect([inRow().getAttribute('aria-disabled'), inRow().title]).toEqual(['true', 'Create a project to connect an AI assistant'])
  cleanup()
  for (const status of ['signedIn', 'restoring']) {
    H.status = status
    render(<AppShell />)
    expectPlace('Connect AI')
    expect([status, inRow().title]).toEqual([status, "Your projects haven't loaded yet"])
    cleanup()
  }
})

it('no number shortcut reaches it, and a press leaves the tab and the address as they are', async () => {
  seed()
  render(<AppShell />)
  for (const key of ['6', '0']) fireEvent.keyDown(document, { key })
  expect(screen.queryByRole('dialog')).toBeNull()
  fireEvent.click(inRow())
  // The window it opens is outside the navigation row.
  const window = screen.getByRole('dialog', { name: 'Connect an AI assistant' })
  expect([app('app').contains(window), document.querySelector('nav')!.contains(window), nav.push.mock.calls.length]).toEqual([true, false, 0])
  expect([...document.querySelectorAll('nav [aria-current]')].map(text)).toEqual(['Projects'])
})

it('a start that fails shows its notice in the notices slot, after the teardown caution and before the first-run notice', async () => {
  seed()
  localStorage.setItem(AI_CONSENT_KEY, JSON.stringify({ version: AI_CONSENT_VERSION, date: T, read: true }))
  render(<AppShell />)
  await act(async () => { fireEvent.click(inRow()) })
  const slot = [...app('notices').children]
  const at = (words: string) => slot.findIndex((n) => n.textContent!.includes(words))
  const own = at("Connect AI couldn't start.")
  expect([at('Your AI assistant may still be connected.'), own, at('Terms of Service')]).toEqual([own - 1, own, own + 1])
  expect(app('utils').textContent).not.toContain('failed')
})
