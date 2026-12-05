// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { describe, it, expect } from 'vitest'
import { UNTITLED, isWhitespaceOnly } from './untitled'

describe('UNTITLED', () => {
  it('is landing\'s word, and only whitespace-only text is blank', () => {
    expect(UNTITLED).toBe('Untitled')
    for (const blank of [' ', '   ', '\t\n', ' ']) expect(isWhitespaceOnly(blank)).toBe(true)
    for (const other of ['', 'A', ' A ', null, undefined, 3]) expect(isWhitespaceOnly(other)).toBe(false)
  })
})
