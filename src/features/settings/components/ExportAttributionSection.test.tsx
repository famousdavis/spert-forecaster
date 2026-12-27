// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// The hints in Settings → Export Attribution, written out on purpose.
import { describe, it, expect, afterEach } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { ExportAttributionSection } from './ExportAttributionSection'

afterEach(cleanup)

describe('Export Attribution', () => {
  it('hints at a team name, and nothing else, for the Identifier', () => {
    render(<ExportAttributionSection />)
    expect(screen.getByLabelText('Identifier').getAttribute('placeholder')).toBe('e.g., team name')
    expect(screen.getByLabelText('Name').getAttribute('placeholder')).toBe('e.g., Jane Smith')
  })
})
