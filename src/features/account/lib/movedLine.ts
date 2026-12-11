// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { MOVED_LINE_KEY, lsJSON, lsRemove } from './keys'

/** `spert_acct:movedLine`: projects a move took out of this browser since the last "Got it" (§7.4, P3). */
export interface MovedLineRecord {
  n: number
  /** When the last such move finished: epoch ms or an ISO string. */
  at: number | string
}

/** The stored line, or null when absent or not that shape. The per-account phase writes it; this step only reads it. */
export function readMovedLine(): MovedLineRecord | null {
  const v = lsJSON<{ n?: unknown; at?: unknown }>(MOVED_LINE_KEY)
  if (v === null || typeof v !== 'object') return null
  const { n, at } = v
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 1) return null
  if (typeof at !== 'number' && typeof at !== 'string') return null
  if (Number.isNaN(new Date(at).getTime())) return null
  return { n, at }
}

/** "Got it". */
export function clearMovedLine(): void {
  lsRemove(MOVED_LINE_KEY)
}
