// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * The account's latest RAW rows (ACCT26 BUILD-SPEC §5, §6; Step 1b §2.8): every project document the signed-in account
 * can read (owned or member), by document id, as the sync last received them: the settle's server read (`load`, K7),
 * then each snapshot. The per-account phase and every candidate listing read them; the sync is the only writer.
 * Page memory only, and tagged with its uid so a listing never uses another account's rows.
 */

export type AccountRows = ReadonlyMap<string, Record<string, unknown>>
export interface RowsEvent { uid: string; rows: AccountRows; source: 'load' | 'snapshot' }

let latest: RowsEvent | null = null
const listeners = new Set<(e: RowsEvent) => void>()

export function publishAccountRows(uid: string, docs: ReadonlyMap<string, unknown>, source: RowsEvent['source']): void {
  const rows = new Map<string, Record<string, unknown>>()
  for (const [id, d] of docs) if (typeof d === 'object' && d !== null) rows.set(id, d as Record<string, unknown>)
  latest = { uid, rows, source }
  for (const fn of listeners) {
    try {
      fn(latest)
    } catch (e) {
      console.error('[spert-account] a rows listener threw', e)
    }
  }
}

/** The latest rows of `uid`, or null when none were received for it. */
export function latestAccountRows(uid: string): AccountRows | null {
  return latest?.uid === uid ? latest.rows : null
}

export function subscribeAccountRows(fn: (e: RowsEvent) => void): () => void {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}

/** A session ended: its rows go with it. */
export function forgetAccountRows(): void {
  latest = null
}
