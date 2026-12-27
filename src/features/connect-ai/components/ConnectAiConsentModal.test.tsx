// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// The consent window's words, held whole. They are written out here on purpose: the AI Consent Notice quotes them, so
// a change to one word has to change this file too.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'

vi.mock('@/shared/firebase/config', () => ({ db: null, functionsInstance: null, isFirebaseAvailable: false, auth: null }))

import { ConnectAiConsentModal } from './ConnectAiConsentModal'

afterEach(cleanup)

/** Every piece of text on the window, top to bottom, one entry per block, with the spaces a browser would show. */
function visibleBlocks(root: HTMLElement): string[] {
  return [...root.querySelectorAll('h3, p, label > span > span, li, a, button')]
    .filter((el) => el.parentElement?.closest('p, li, a, button') === null) // a link inside a sentence belongs to it
    .map((el) => el.textContent!.replace(/[ \n]+/g, ' ').trim())
}

const WORDS = [
  'Connect an AI assistant',
  'This lets an AI assistant — Claude, ChatGPT, Copilot, Gemini and others — read the project you have open so it can explain your forecast, and answer questions about what the numbers mean.',
  'The connection is read-only. The AI cannot change anything in SPERT\u00a0Forecaster.',
  'Read Mode',
  "Upload a copy of the currently open project to SPERT's cloud so the assistant can read it. Without this, the assistant can still explain how forecasting works, but cannot see your data. You can turn Read Mode off at any time, which deletes the uploaded copy.",
  'Only the project you have open is uploaded. If you open another, it replaces the copy and is shared instead.',
  'The copy is deleted when you disconnect, turn Read Mode off, sign in or sign out. If the relay server cannot be reached at that moment, it is deleted later.',
  'Read Mode uploads the copy whether or not you are signed in.',
  'The connection expires seven days after it was last used, and 30 days after you connected at the latest. The copy is deleted soon after.',
  'By pressing Connect, you agree to the Terms of Service.',
  'AI privacy notice',
  'Cancel',
  'Connect',
]

const open = () => {
  render(<ConnectAiConsentModal open onCancel={() => {}} onConfirm={() => {}} />)
  return screen.getByRole('dialog', { name: 'Connect an AI assistant' })
}

describe('the consent window', () => {
  it('says exactly the approved words, in this order, with the Terms sentence just above the bottom row', () => {
    expect(visibleBlocks(open())).toEqual(WORDS)
  })

  it('shows nothing outside those blocks', () => {
    const squeeze = (s: string) => s.replace(/[ \n]+/g, '')
    expect(squeeze(open().textContent!)).toBe(squeeze(WORDS.join('')))
  })

  it('links "Terms of Service" to the Terms in a new tab, looking like the AI privacy notice link', () => {
    const dialog = open()
    const terms = within(dialog).getByRole('link', { name: 'Terms of Service' })
    const privacy = within(dialog).getByRole('link', { name: 'AI privacy notice' })
    expect(['href', 'target', 'rel'].map((a) => terms.getAttribute(a)))
      .toEqual(['https://spertsuite.com/TOS.pdf', '_blank', 'noopener noreferrer'])
    expect(terms.className).toBe(privacy.className)
  })
})
