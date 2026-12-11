// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * The account's latest RAW rows (ACCT26 BUILD-SPEC §5, §6; Step 1b §2.8): every project document the signed-in account
 * can read (owned or member), by document id, as the sync last received them: the settle's server read (`load`, K7),
 * then each snapshot. The per-account phase and every candidate listing read them; the sync is the only writer. Each
 * row carries whether it is server-confirmed (FX13, below).
 * Page memory only, and tagged with its uid so a listing never uses another account's rows.
 */

/**
 * The rows, and which of them are SERVER-CONFIRMED (FX13). One basis, the same for the settle's read and each snapshot:
 * a row is confirmed when the SDK read its document with `metadata.hasPendingWrites === false`. A document read with a
 * pending write of this client (the SDK's latency-compensated copy, measured on the emulator: an offline snapshot read
 * `doneValue 13, hasPendingWrites true` while the server held 8) is in the rows but not confirmed. The `source` of an
 * event is not the basis: the SDK's `getDocsFromServer` reads through a snapshot listener too (so its documents carry
 * the same metadata), and a late subscriber is handed the latest rows as `load` whatever their source.
 *
 * Only a confirmed row may identify, and so remove, a held unsent change (`perAccount.ts` `identifyUnsent`) or a legacy
 * row (`legacy.ts` `identifyLegacy`); an unconfirmed one leaves it kept and offered. Likewise only a confirmed row gives
 * a browser project a `kept` record (`perAccount.ts` `recordRecognised`, FX23). `confirmed` is positive: an id the
 * reader did not vouch for (no metadata, or an older caller) is unconfirmed.
 */
export interface AccountRows extends ReadonlyMap<string, Record<string, unknown>> {
  readonly confirmed: ReadonlySet<string>
}
export interface RowsEvent { uid: string; rows: AccountRows; source: 'load' | 'snapshot' }

/** The rows of `docs` (objects only), `confirmed` restricted to the ids present. */
export function makeAccountRows(docs: ReadonlyMap<string, unknown>, confirmed: ReadonlySet<string>): AccountRows {
  const rows = new Map<string, Record<string, unknown>>()
  for (const [id, d] of docs) if (typeof d === 'object' && d !== null) rows.set(id, d as Record<string, unknown>)
  return Object.assign(rows, { confirmed: new Set([...confirmed].filter((id) => rows.has(id))) as ReadonlySet<string> })
}

/** No rows (a listing before any were received). */
export const emptyAccountRows = (): AccountRows => makeAccountRows(new Map(), new Set())

/** FX13: the row of `id` was read from the server with no pending write of this client. */
export function isConfirmedRow(rows: AccountRows, id: string): boolean {
  return rows.confirmed.has(id)
}

/** FX23: only the server-confirmed rows of `rows` (`isConfirmedRow`), all of them confirmed. */
export function confirmedRowsOf(rows: AccountRows): AccountRows {
  return makeAccountRows(new Map([...rows].filter(([id]) => isConfirmedRow(rows, id))), rows.confirmed)
}

let latest: RowsEvent | null = null
const listeners = new Set<(e: RowsEvent) => void>()

/** `confirmed`: the ids the reader saw with `metadata.hasPendingWrites === false` (FX13). */
export function publishAccountRows(
  uid: string, docs: ReadonlyMap<string, unknown>, source: RowsEvent['source'], confirmed: ReadonlySet<string>,
): void {
  latest = { uid, rows: makeAccountRows(docs, confirmed), source }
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
