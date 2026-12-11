// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// T7 (ACCOUNT-CONTRACT §4, §9.1; Step 1 §6): the status the chip starts in. The chip's three states, names, its
// never being hidden and its server render are in `ui.dialog.test.tsx` ("T7: the chip") and `ui.words.test.tsx`
// ("T7: the chip's server render"); this file holds the page's first status, each half of its rule alone.
import { describe, it, expect, afterEach, vi } from 'vitest'
import { initialStatus } from '../lib/session-store'

afterEach(() => {
  localStorage.clear()
  vi.unstubAllEnvs()
})
const firebase = (on: boolean) => {
  vi.stubEnv('NEXT_PUBLIC_FIREBASE_API_KEY', on ? 'k' : '')
  vi.stubEnv('NEXT_PUBLIC_FIREBASE_PROJECT_ID', on ? 'p' : '')
}

describe('T7: the first status (Restoring only with the hint and Firebase)', () => {
  it('Firebase and the hint: Restoring', () => {
    firebase(true)
    localStorage.setItem('spert_acct:hint', '1')
    expect(initialStatus()).toBe('restoring')
  })

  it('Firebase, no hint: Signed out at once (never Restoring without the hint)', () => {
    firebase(true)
    expect(initialStatus()).toBe('signedOut')
  })

  it('the hint, no Firebase in the build: Signed out at once', () => {
    firebase(false)
    localStorage.setItem('spert_acct:hint', '1')
    expect(initialStatus()).toBe('signedOut')
  })
})
