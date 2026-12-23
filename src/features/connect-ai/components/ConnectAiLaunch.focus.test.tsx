// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// Focus in the two Connect AI modals (v0.50.4, F5 and F6). Open: the modal itself, so its title
// is read (before: focus stayed behind it, on the button). Closed, by any way out: Connect AI, in the
// navigation row since v0.57.0. After Connect in the consent modal the panel opens from nothing (the
// consent modal is gone), so the windows name that button rather than relying on what had focus.
// The consent modal also has Escape, as every other dialog here has. Since v0.57.0 Disconnect asks
// first, in the app's ConfirmDialog above the panel: one Escape closes the question alone.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, act, within, createEvent } from '@testing-library/react'

const H = vi.hoisted(() => ({
  active: false,
  startSession: vi.fn<(read: boolean, onSlow?: () => void) => Promise<string>>(),
  stopSession: vi.fn<() => Promise<void>>(),
}))

vi.mock('@/shared/firebase/config', () => ({
  db: { __fake: true },
  functionsInstance: { __fake: true },
  isFirebaseAvailable: true,
  auth: null,
}))
vi.mock('@/shared/firebase/callables', () => ({ callGeneratePairingCode: async () => ({ code: 'ABCD-1234' }) }))
vi.mock('../hooks/useAiConnectivity', () => ({
  useAiConnectivity: () => ({
    sessionState: { sessionActive: H.active, aiConnected: false, consentRead: true, sessionId: H.active ? 's1' : null, codeUsed: null },
    startSession: H.startSession,
    stopSession: H.stopSession,
    changePermissions: vi.fn(async () => true),
  }),
}))

import { ConnectAiPlaces } from './connect-ai.testkit'
import { useProjectStore } from '@/shared/state/project-store'
import { useSettingsStore } from '@/shared/state/settings-store'
import { AI_CONSENT_KEY, AI_CONSENT_VERSION } from '../constants'

const T = '2026-01-01T00:00:00.000Z'

beforeEach(() => {
  localStorage.removeItem(AI_CONSENT_KEY)
  H.active = false
  H.startSession.mockReset()
  H.stopSession.mockReset()
  H.startSession.mockImplementation(async () => {
    H.active = true
    return 'started'
  })
  H.stopSession.mockResolvedValue(undefined)
  useProjectStore.setState({
    projects: [{ id: 'p0', name: 'P', unitOfMeasure: 'pts', createdAt: T, updatedAt: T }],
    sprints: [],
    viewingProjectId: 'p0',
  })
  useSettingsStore.setState({ projectPrefs: {} })
})
afterEach(() => cleanup())

async function mount() {
  render(<ConnectAiPlaces />)
  await act(async () => {})
}
// Either label: the mock does not re-render the provider when a session starts.
const launcher = () => document.querySelector<HTMLButtonElement>('button.sf-tab')!
const panel = () => screen.queryByRole('dialog', { name: 'Connect AI' })
const consent = () => screen.queryByRole('dialog', { name: 'Connect an AI assistant' })
const question = () => screen.queryByRole('alertdialog', { name: 'End this AI session?' })
const focused = () => document.activeElement
/** Focus the launcher and press it, as a keyboard user does. */
async function openFromLauncher() {
  launcher().focus()
  await act(async () => {
    fireEvent.click(launcher())
  })
}

describe('the panel (an active session)', () => {
  beforeEach(() => {
    H.active = true
  })

  it('opening: focus goes to the panel itself (known-bad: it stayed on the launcher)', async () => {
    await mount()
    await openFromLauncher()
    expect(focused()).toBe(panel())
  })

  it.each([
    ['Close', () => fireEvent.click(within(panel()!).getByRole('button', { name: 'Close' }))],
    ['Done', () => fireEvent.click(within(panel()!).getByRole('button', { name: 'Done' }))],
    ['Escape', () => fireEvent.keyDown(document.activeElement!, { key: 'Escape' })],
    ['the backdrop', () => fireEvent.click(panel()!.previousElementSibling!)],
  ])('closed by %s: back to the launcher (known-bad: <body>)', async (_how, close) => {
    await mount()
    await openFromLauncher()
    act(() => close())
    expect([panel(), focused()]).toEqual([null, launcher()])
  })

  it('opened by a click that moves no focus (Safari, Firefox on macOS): closing still lands on the launcher', async () => {
    await mount()
    expect(focused()).toBe(document.body)
    await act(async () => {
      fireEvent.click(launcher())
    })
    act(() => {
      fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    })
    expect([panel(), focused()]).toEqual([null, launcher()])
  })

  const ask = async () => {
    await mount()
    await openFromLauncher()
    const disconnect = within(panel()!).getByRole('button', { name: 'Disconnect' })
    disconnect.focus()
    fireEvent.click(disconnect)
    return disconnect
  }

  it('Disconnect asks first, in the approved words, with focus on Cancel; nothing has ended', async () => {
    await ask()
    const q = question()!
    expect(q.textContent).toBe('End this AI session?The AI will be disconnected and will no longer be able to read your project. To use an AI again, press Connect AI to start a new session.CancelDisconnect')
    expect([focused(), H.stopSession.mock.calls.length]).toEqual([within(q).getByRole('button', { name: 'Cancel' }), 0])
    // Above the panel: both are fixed at the same z-index, so the later one in the document is on top.
    expect(panel()!.compareDocumentPosition(q) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // The red button.
    expect(within(q).getByRole('button', { name: 'Disconnect' }).className).toContain('bg-spert-error')
  })

  it('Cancel: the panel stays, nothing has ended, focus is back on Disconnect', async () => {
    const disconnect = await ask()
    fireEvent.click(within(question()!).getByRole('button', { name: 'Cancel' }))
    expect([question(), panel() !== null, focused(), H.stopSession.mock.calls.length]).toEqual([null, true, disconnect, 0])
  })

  it('one Escape closes the question alone; the next one closes the panel', async () => {
    const disconnect = await ask()
    act(() => { fireEvent.keyDown(document.activeElement!, { key: 'Escape' }) })
    expect([question(), panel() !== null, focused()]).toEqual([null, true, disconnect])
    act(() => { fireEvent.keyDown(document.activeElement!, { key: 'Escape' }) })
    expect([panel(), focused(), H.stopSession.mock.calls.length]).toEqual([null, launcher(), 0])
  })

  it('confirmed: the session ends once, the panel closes, focus goes to the launcher', async () => {
    let end!: () => void
    H.stopSession.mockImplementation(() => new Promise((r) => { end = r }))
    await ask()
    await act(async () => {
      fireEvent.click(within(question()!).getByRole('button', { name: 'Disconnect' }))
    })
    // While it ends: the panel holds focus, because its Disconnect is disabled.
    expect([question(), focused()]).toEqual([null, panel()])
    expect(within(panel()!).getByRole<HTMLButtonElement>('button', { name: 'Disconnecting…' }).disabled).toBe(true)
    await act(async () => { end() })
    expect([H.stopSession.mock.calls.length, panel(), focused()]).toEqual([1, null, launcher()])
  })
})

describe('the consent modal (no session, no consent on record)', () => {
  it('opening: focus goes to the modal itself (known-bad: it stayed on the launcher)', async () => {
    await mount()
    await openFromLauncher()
    expect(focused()).toBe(consent())
  })

  it('Cancel: back to the launcher (known-bad: <body>)', async () => {
    await mount()
    await openFromLauncher()
    fireEvent.click(within(consent()!).getByRole('button', { name: 'Cancel' }))
    expect([consent(), focused()]).toEqual([null, launcher()])
  })

  it('opened by a click that moves no focus (Safari, Firefox on macOS): Cancel still lands on the launcher', async () => {
    await mount()
    expect(focused()).toBe(document.body)
    await act(async () => {
      fireEvent.click(launcher())
    })
    fireEvent.click(within(consent()!).getByRole('button', { name: 'Cancel' }))
    expect([consent(), focused()]).toEqual([null, launcher()])
  })

  it('Escape closes it, is marked handled, and focus goes back to the launcher (known-bad: no Escape)', async () => {
    await mount()
    await openFromLauncher()
    const event = createEvent.keyDown(document.activeElement!, { key: 'Escape' })
    act(() => {
      fireEvent(document.activeElement!, event)
    })
    expect([consent(), event.defaultPrevented, H.startSession.mock.calls.length, focused()]).toEqual([null, true, 0, launcher()])
  })

  it('Connect: the panel opens with focus, and closing it returns to the launcher', async () => {
    await mount()
    await openFromLauncher()
    await act(async () => {
      fireEvent.click(within(consent()!).getByRole('button', { name: 'Connect' }))
    })
    expect([consent(), focused()]).toEqual([null, panel()])
    act(() => {
      fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    })
    expect([panel(), focused()]).toEqual([null, launcher()])
  })
})

describe('consent on record, and no stored session (it could not be resumed)', () => {
  it('starts with the recorded Read Mode choice and does not ask for consent again', async () => {
    localStorage.setItem(AI_CONSENT_KEY, JSON.stringify({ version: AI_CONSENT_VERSION, date: T, read: true }))
    await mount()
    await act(async () => { fireEvent.click(launcher()) })
    expect([consent(), H.startSession.mock.calls.map(([read]) => read)]).toEqual([null, [true]])
  })
})
