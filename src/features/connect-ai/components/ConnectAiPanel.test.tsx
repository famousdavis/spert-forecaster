// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// The panel's two lines of v0.57.0: "An AI assistant used your code …", directly under the status line, and the link to
// the setup page, directly under the code's small print. (The Disconnect question is ConnectAiLaunch.focus.test.tsx's;
// the line's words and times are code-used.test.ts's.)
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, act, within } from '@testing-library/react'

const H = vi.hoisted(() => ({ code: vi.fn<() => Promise<{ code: string }>>() }))
vi.mock('@/shared/firebase/config', () => ({ functionsInstance: { __fake: true } }))
vi.mock('@/shared/firebase/callables', () => ({ callGeneratePairingCode: H.code }))

import { ConnectAiPanel } from './ConnectAiPanel'
import type { AiSessionState, CodeUsed } from '../hooks/useAiConnectivity'

beforeEach(() => { H.code.mockReset().mockResolvedValue({ code: 'ABCD-1234' }) })
afterEach(() => cleanup())

const element = (over: Partial<AiSessionState> = {}, open = true) => (
  <ConnectAiPanel
    open={open}
    onClose={() => {}}
    sessionState={{ sessionActive: true, aiConnected: false, consentRead: true, sessionId: 's1', codeUsed: null, ...over }}
    onChangePermissions={async () => true}
    onDisconnect={async () => {}}
  />
)
const show = async (over?: Partial<AiSessionState>) => {
  const view = render(element(over))
  await act(async () => {})
  return view
}
const line = () => within(screen.getByRole('dialog')).getByRole('status')
const used = (codeUsed: CodeUsed) => ({ codeUsed })

describe('the "code was used" line', () => {
  it.each([
    ['Waiting for an AI assistant to connect.', false],
    ['An AI assistant is connected.', true],
  ])('its status element is always there, empty, directly under "%s"', async (status, aiConnected) => {
    await show({ aiConnected })
    expect([line().textContent, line().previousElementSibling?.textContent]).toEqual(['', status])
    // Not hidden while it is empty: a live region that is not rendered may not be announced when it fills.
    expect(line().className).not.toMatch(/hidden/)
  })

  it('a code used while the panel is open fills the same element, in words only', async () => {
    const { rerender } = await show()
    const before = line()
    rerender(element(used(Date.now())))
    expect(line()).toBe(before)
    expect(line().textContent).toMatch(/^An AI assistant used your code at .+\. If you didn't give it the code, press Disconnect\.$/)
    expect(line().children).toHaveLength(0)
    expect(line().className).toContain('text-sm')
  })

  it('its space, two lines high, is there before any use and is the same after it, so nothing in the panel moves', async () => {
    // jsdom has no layout, so this pins the classes: 40 px is two lines of the 14 px text. The positions were measured in Chrome.
    const { rerender } = await show()
    const before = line().className
    expect(before.split(' ')).toEqual(expect.arrayContaining(['min-h-10', 'text-sm']))
    for (const codeUsed of [Date.now(), Date.now() - 3 * 86_400_000, 'unknown'] as const) {
      rerender(element(used(codeUsed)))
      expect(line().textContent).not.toBe('')
      expect(line().className).toBe(before)
    }
  })

  it('closing the panel does not clear it; without a time it has none', async () => {
    const { rerender } = await show(used('unknown'))
    const words = "An AI assistant has used your code. If you didn't give it the code, press Disconnect."
    expect(line().textContent).toBe(words)
    rerender(element(used('unknown'), false))
    expect(screen.queryByRole('dialog')).toBeNull()
    rerender(element(used('unknown')))
    await act(async () => {})
    expect(line().textContent).toBe(words)
  })
})

describe('the setup link', () => {
  const link = () => screen.getByRole('link', { name: 'Connect AI setup page (opens in a new tab)' })
  const expectLink = () => {
    expect([link().getAttribute('href'), link().getAttribute('target'), link().getAttribute('rel')]).toEqual(['https://spertsuite.com/help/connect-ai', '_blank', 'noopener noreferrer'])
    // The words as they are read on screen; only the last ones are the link.
    const seen = (e: Element) => { const c = e.cloneNode(true) as Element; c.querySelector('.sf-sr')!.remove(); return c.textContent!.trim() }
    expect([seen(link().parentElement!), seen(link())]).toEqual(['First time with this AI? See the Connect AI setup page ↗', 'Connect AI setup page ↗'])
    // The arrow is decoration, and cannot wrap away from the last word.
    const arrow = link().querySelector('[aria-hidden="true"]')!
    expect([arrow.textContent, arrow.parentElement!.textContent, arrow.parentElement!.className]).toEqual([' ↗', 'page ↗', 'whitespace-nowrap'])
    return link().parentElement!
  }

  it('sits between the code’s small print and the copy buttons', async () => {
    await show()
    const p = expectLink()
    expect(p.previousElementSibling?.textContent).toBe('Single-use, expires in 15 minutes.')
    expect([...p.nextElementSibling!.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Copy code', 'Copy prompt for your AI'])
  })

  it('is there while the code loads', async () => {
    H.code.mockReturnValue(new Promise(() => {}))
    await show()
    expect(expectLink().previousElementSibling?.textContent).toBe('Generating…')
  })

  it('is there when the code could not be made', async () => {
    H.code.mockRejectedValue(new Error('unavailable'))
    await show()
    expect(expectLink().previousElementSibling?.textContent).toContain('Could not generate a pairing code.')
  })
})
