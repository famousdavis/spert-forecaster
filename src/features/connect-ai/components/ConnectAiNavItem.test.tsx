// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// Connect AI in the navigation row, state by state (FRAME-CONTRACT §7, v0.57.0): one native button in every state, with
// the frame's `.sf-tab` and nothing of its own; "Connect AI" with no session, "AI" with a dot before it while one is
// live; unavailable, with the reason, where there is nothing to connect to. Its place in the row is
// ConnectAiPlace.test.tsx's.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react'
import { contrast, frameToken, readsToken, type Theme } from '@/styles/frame-tokens.testkit'

const H = vi.hoisted(() => ({
  firebase: true,
  live: false,
  aiConnected: false,
  startSession: vi.fn(async () => 'started'),
}))
vi.mock('@/shared/firebase/config', () => ({
  db: { __fake: true },
  functionsInstance: { __fake: true },
  get isFirebaseAvailable() { return H.firebase },
  auth: null,
}))
vi.mock('@/shared/firebase/callables', () => ({ callGeneratePairingCode: async () => ({ code: 'ABCD-1234' }) }))
vi.mock('../hooks/useAiConnectivity', () => ({
  useAiConnectivity: () => ({
    sessionState: { sessionActive: H.live, aiConnected: H.aiConnected, consentRead: true, sessionId: H.live ? 's1' : null, codeUsed: null },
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
const project = (id: string) => ({ id, name: id, unitOfMeasure: 'pts', createdAt: T, updatedAt: T })
const seed = (ids: string[], archived: string[] = []) => {
  useProjectStore.setState({ projects: ids.map(project), sprints: [], viewingProjectId: ids[0] ?? null })
  useSettingsStore.setState({ projectPrefs: Object.fromEntries(archived.map((id) => [id, { archived: true }])) })
}
beforeEach(() => {
  Object.assign(H, { firebase: true, live: false, aiConnected: false })
  H.startSession.mockClear()
  localStorage.removeItem(AI_CONSENT_KEY)
  seed(['p1'])
})
afterEach(() => cleanup())

const button = () => document.querySelector<HTMLButtonElement>('button')!
const attributes = () => Object.fromEntries([...button().attributes].map((a) => [a.name, a.value]))
const dot = () => button().querySelector('span')

const NO_PROJECT = 'Create a project to connect an AI assistant'
const ALL_ARCHIVED = 'Create or unarchive a project to connect an AI assistant'
const NOT_LOADED = "Your projects haven't loaded yet"

describe('available', () => {
  it('no session: "Connect AI", named by its visible words, with the hover text and no attribute of any other state', () => {
    render(<ConnectAiPlaces />)
    expect(attributes()).toEqual({ type: 'button', class: 'sf-tab', title: 'Connect an AI assistant' })
    expect(screen.getByRole('button', { name: 'Connect AI' })).toBe(button())
    expect(button().children).toHaveLength(0)
  })

  it.each([
    ['active', true, ['animate-pulse', 'bg-(--sf-accent)']],
    ['quiet', false, ['bg-(--sf-text-muted)']],
  ])('a live session, the assistant %s: a dot, then "AI", named "AI"', (_s, aiConnected, own) => {
    Object.assign(H, { live: true, aiConnected })
    render(<ConnectAiPlaces />)
    expect(attributes()).toEqual({ type: 'button', class: 'sf-tab', title: 'AI session active' })
    expect(screen.getByRole('button', { name: 'AI' })).toBe(button())
    expect([...button().childNodes].map((n) => n.textContent)).toEqual(['', 'AI'])
    // 6 × 6 px and a 6 px margin; colour from the frame's tokens; it pulses only while the assistant is active.
    expect([dot()!.getAttribute('aria-hidden'), dot()!.className.split(' ').sort()]).toEqual(['true', ['h-1.5', 'mr-1.5', 'rounded-full', 'w-1.5', ...own].sort()])
  })

  it('the text and the dots reach their contrast floors through the frame’s tokens, light and dark, with more contrast too', () => {
    expect([readsToken('.sf-tab', 'color'), readsToken('.sf-tab:hover', 'color')]).toEqual(['--sf-text-muted', '--sf-text'])
    for (const t of ['light', 'dark'] as Theme[]) for (const c of ['no-preference', 'more'] as const) {
      const page = frameToken('--sf-page', t, c)
      for (const text of ['--sf-text-muted', '--sf-text']) expect(contrast(frameToken(text, t, c), page), `${text} ${t} ${c}`).toBeGreaterThanOrEqual(4.5)
      for (const mark of ['--sf-accent', '--sf-text-muted']) expect(contrast(frameToken(mark, t, c), page), `${mark} ${t} ${c}`).toBeGreaterThanOrEqual(3)
    }
  })
})

describe('unavailable', () => {
  const CASES = [
    ['no project', () => seed([]), false, NO_PROJECT],
    ['every project archived', () => seed(['p1', 'p2'], ['p1', 'p2']), false, ALL_ARCHIVED],
    ['the projects not loaded yet', () => seed([]), true, NOT_LOADED],
  ] as const

  it.each(CASES)('%s: "Connect AI", aria-disabled and never disabled, its title the reason', (_n, arrange, projectsWait, reason) => {
    arrange()
    render(<ConnectAiPlaces projectsWait={projectsWait} />)
    // No aria-haspopup, aria-expanded or aria-controls either: these are all its attributes.
    expect(attributes()).toEqual({ type: 'button', class: 'sf-tab', 'aria-disabled': 'true', title: reason })
    expect(screen.getByRole('button', { name: 'Connect AI', description: reason })).toBe(button())
    expect([button().disabled, button().tabIndex, button().childNodes.length]).toEqual([false, 0, 1])
    button().focus()
    expect(document.activeElement).toBe(button())
  })

  it('a press opens nothing, starts nothing and says nothing, with or without consent on record', async () => {
    seed([])
    for (const consent of [false, true]) {
      if (consent) localStorage.setItem(AI_CONSENT_KEY, JSON.stringify({ version: AI_CONSENT_VERSION, date: T, read: true }))
      const { container, unmount } = render(<ConnectAiPlaces />)
      const before = container.innerHTML
      // Enter and Space on a native button arrive as a click too; the browser's own keys are checked in Chrome.
      await act(async () => { fireEvent.click(button()) })
      expect([container.innerHTML, H.startSession.mock.calls.length]).toEqual([before, 0])
      unmount()
    }
  })

  it('MUST-DIFFER: the same press with a project asks for consent, and with consent on record starts', async () => {
    const { unmount } = render(<ConnectAiPlaces />)
    fireEvent.click(button())
    expect(screen.getByRole('dialog', { name: 'Connect an AI assistant' })).toBeTruthy()
    unmount()
    localStorage.setItem(AI_CONSENT_KEY, JSON.stringify({ version: AI_CONSENT_VERSION, date: T, read: true }))
    render(<ConnectAiPlaces />)
    await act(async () => { fireEvent.click(button()) })
    expect(H.startSession).toHaveBeenCalledTimes(1)
  })

  it('one project unarchived, or with only a colour set, is enough', () => {
    seed(['p1', 'p2'], ['p1'])
    render(<ConnectAiPlaces projectsWait />)
    expect(button().hasAttribute('aria-disabled')).toBe(false)
  })

  it.each([['no project', [], []], ['every project archived', ['p1'], ['p1']]] as const)(
    'a live session with %s keeps "AI" and its dot, and opens the panel, so Disconnect stays in reach', async (_n, ids, archived) => {
      seed([...ids], [...archived])
      Object.assign(H, { live: true, aiConnected: true })
      render(<ConnectAiPlaces />)
      expect(attributes()).toEqual({ type: 'button', class: 'sf-tab', title: 'AI session active' })
      expect([button().textContent, dot() !== null]).toEqual(['AI', true])
      await act(async () => { fireEvent.click(button()) })
      expect(screen.getByRole('button', { name: 'Disconnect' })).toBeTruthy()
    })
})

describe('across states', () => {
  it('it is one and the same button, and keyboard focus stays on it', () => {
    seed([])
    const { rerender } = render(<ConnectAiPlaces />)
    const first = button()
    first.focus()
    const seen = [first.textContent]
    act(() => seed(['p1']))
    for (const [live, aiConnected] of [[false, false], [true, false], [true, true], [false, false]]) {
      Object.assign(H, { live, aiConnected })
      rerender(<ConnectAiPlaces />)
      seen.push(`${button().textContent} ${dot()?.className.includes('animate-pulse') ?? '-'}`)
      expect([button() === first, document.activeElement === first, document.querySelectorAll('button').length]).toEqual([true, true, 1])
    }
    expect(seen).toEqual(['Connect AI', 'Connect AI -', 'AI false', 'AI true', 'Connect AI -'])
  })

  it.each([['idle', false], ['live', true]])('with no Firebase settings it is hidden (%s)', (_s, live) => {
    Object.assign(H, { firebase: false, live })
    const { container } = render(<ConnectAiPlaces />)
    expect(container.innerHTML).toBe('')
  })
})
