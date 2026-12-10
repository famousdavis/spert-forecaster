// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// The SPERT® Suite account module is VENDORED (ACCOUNT-CONTRACT.md §13, T10): a byte-for-byte copy of the canonical
// spert-suite-docs/suite/frame/spert-account.ts, the same in every app. Never edit this copy: a change goes to the
// canonical file, raises ACCOUNT_VERSION, and is copied into every app, one PR each; then this pin changes with it.
import { describe, it, expect } from 'vitest'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ACCOUNT_VERSION, plainText, termsSentence } from './spert-account'
import { FC_WORDS } from '@/features/account/lib/words'

const VENDORED = join(import.meta.dirname, 'spert-account.ts')
/** The canonical file's md5 at spert-suite-docs d980d84 (ACCOUNT_VERSION 2). */
const CANONICAL_MD5 = '92b4b85e8e0f9dc1933775d96ffab478'

describe('the vendored account module', () => {
  it('is byte-identical to the canonical file (md5)', () => {
    expect(createHash('md5').update(readFileSync(VENDORED)).digest('hex')).toBe(CANONICAL_MD5)
  })

  it('is ACCOUNT_VERSION 2', () => {
    expect(ACCOUNT_VERSION).toBe('2')
  })

  it("speaks Forecaster's words", () => {
    expect(plainText(termsSentence(FC_WORDS))).toBe(
      'Cloud Storage stores your project planning data in Firebase/Firestore on Google Cloud. Use is governed by the ' +
        'Terms of Service and Privacy Policy for SPERT® Suite web apps.',
    )
  })
})
