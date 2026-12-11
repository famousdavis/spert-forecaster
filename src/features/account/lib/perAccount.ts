// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { BOOT_KEY, OLD_MODE_KEY, lsGet, lsRemove, readOldMode } from './keys'
import { withAccountLock } from './lock'
import { confirmedRowsOf, isConfirmedRow, type AccountRows } from './accountRows'
import { identifyLegacy } from './legacy'
import { docContent, projectContent } from './fingerprint'
import { legacyItemsFrom, localItems, readItem, removeItem, unsentItems, type Item } from './items'
import { isOnPage } from './onResultScreen'
import { forgetMigrationIds, recognise, type Recognition } from './recognise'
import {
  addMovedLine, candidateKey, getDismissed, getRecord, listRecords, pendingForAnyUid, putRecord, removeRecord,
  removeUnsent, type ListedRecord,
} from './records'

/**
 * The per-account phase and every candidate listing (ACCOUNT-CONTRACT §3.4, §7.1, §7.2; BUILD-SPEC §5, §6; Step 1
 * §3.3), under the account's lock (K3), over the latest raw rows of the account (the settle's server read, then each
 * snapshot). The caller does not run it while that read has not succeeded (§9.4).
 *
 * 1. Recognise every browser project with no record for this uid (`recognise.ts`); one recognised on a server-confirmed
 *    row gets a `kept` record (its fingerprint now; FX23: one equal only to a row with this client's pending write is
 *    "may", and gets none). A later listing writes none for an item this page is moving or showing on its result
 *    screen (`onResultScreen.ts`, FX2).
 * 2. At the phase only (K1: "at the result screen's Close, or when it is resolved at load"), resolve this uid's
 *    records: a `moved` record whose item is present removes the item ONLY on a fingerprint match (R1) and adds to the
 *    moved line; on a mismatch the record goes and the item is a candidate again; an item gone drops its `moved` or
 *    `kept` record (P5). A later listing resolves nothing: a `moved` record waits for its result screen's Close, or,
 *    if that page died or its session ended, for the next phase. At every listing `pending` records go to the retry.
 * 3. Identify this uid's legacy records (`legacy.ts`), through the recogniser's rungs (K4, FX7), and its held unsent
 *    changes (`identifyUnsent`, K4, FX8), against server-confirmed rows only (FX13).
 * 4. Candidates from the three sources alike (K4): readable; no `pending` record of ANY account; no unchanged `kept`
 *    record of this uid; not recognised. "May already be in your account" and dismissed ones are listed, uncounted.
 * 5. At the phase only: D10 (`d10`), and the uid's `spert-migration-ids` entry is forgotten.
 *
 * Never reads or writes another uid's stores or records (other uids' records are only READ for K4).
 */

export interface Candidate extends Item {
  /** `{src}:{id}`: the dismissed list's key. */
  key: string
  counted: boolean
  mayAlready: boolean
  dismissed: boolean
}

export interface Listing {
  candidates: Candidate[]
  counted: number
  /** This uid's `pending` records, for the retry (P1), which takes the lock itself. */
  pending: ListedRecord[]
  /** Items that could not be read: never listed or counted (P6). */
  unreadable: number
}

export interface PhaseInput {
  uid: string
  rows: AccountRows
  /** This account settled by restoring a session the boot phase hinted at (FC's D10 tightening). */
  settledByRestoreWithHint: boolean
  /** An invitation token is waiting: D10 neither opens nor is consumed (R5). */
  inviteTokenPresent: boolean
  now?: number
}

export interface PhaseResult extends Listing {
  openOffer: 'd10' | null
}

/**
 * FX23: what step 1 records rests on SERVER-CONFIRMED rows only (FX13's basis, `isConfirmedRow`). The recogniser runs
 * over the confirmed rows first; an item it recognises only on a row carrying this client's unsent write is "May
 * already be in your account" (listed, uncounted) and gets no record, so a listing with that row confirmed decides it,
 * and if the write is lost, the item is still offered.
 */
function recogniseConfirmed(uid: string, item: Item, rows: AccountRows, confirmed: AccountRows, originRef: string): Recognition {
  const sure = recognise(uid, item.project, item.sprints, confirmed, originRef)
  if (sure?.kind === 'recognised') return sure
  const seen = recognise(uid, item.project, item.sprints, rows, originRef)
  return seen?.kind === 'recognised' ? { kind: 'may' } : seen
}

/** Step 1. */
function recordRecognised(uid: string, items: Item[], rows: AccountRows, originRef: string, now: number, atPhase: boolean): Map<string, Recognition> {
  const found = new Map<string, Recognition>()
  const confirmed = confirmedRowsOf(rows)
  for (const item of items) {
    if (getRecord(uid, item.src, item.id) !== null) continue
    const r = recogniseConfirmed(uid, item, rows, confirmed, originRef)
    found.set(candidateKey(item.src, item.id), r)
    if (r?.kind === 'recognised' && (atPhase || !isOnPage(uid, item.src, item.id))) {
      putRecord(uid, item.src, item.id, { accountId: r.accountId, at: now, fp: item.fp, state: 'kept', name: item.name })
    }
  }
  return found
}

/** Step 2: resolves only at the phase; every listing collects the `pending` records. */
function resolveRecords(uid: string, now: number, atPhase: boolean): ListedRecord[] {
  const pending: ListedRecord[] = []
  let removed = 0
  for (const r of listRecords(uid)) {
    if (r.rec.state === 'pending') {
      pending.push(r)
      continue
    }
    if (!atPhase) continue
    const item = readItem(uid, r.src, r.id)
    if (r.rec.state === 'moved' && item && item.fp === r.rec.fp) {
      removeItem(uid, r.src, r.id)
      removed++
    }
    if (r.rec.state === 'moved' || !item) removeRecord(uid, r.src, r.id)
  }
  if (removed > 0) addMovedLine(removed, now)
  return pending
}

/**
 * Step 3, held unsent changes (K4 as it stands for them, contract §19 2026-12-11; FX8): a hold equal in content to its
 * own account item (the row of its `sourceId`, owned or member: rung (a)) is a recognised earlier upload, its write
 * having reached the account after all (a flush that timed out after sending). It is not a candidate, so it is neither
 * counted nor opens the offer, and its hold is REMOVED as identified, as an identified legacy copy is (D24 W-Q1): a hold
 * keeps changes that had not reached the account (§8.1, §8.3), and this one has none. A hold with an upload record of
 * this uid is left to its record; after the phase, one this page is moving or showing on its result screen (FX2) is
 * left in place, unlisted.
 *
 * FX13: only a SERVER-CONFIRMED row identifies a hold (`accountRows.ts`: read with `metadata.hasPendingWrites` false).
 * A row carrying this client's own unsent write is not evidence that the account has the change: the hold stays and is
 * a candidate, and a later confirmed row (a snapshot, or the next settle's read) identifies it.
 */
function identifyUnsent(uid: string, items: Item[], rows: AccountRows, atPhase: boolean): Item[] {
  return items.filter((item) => {
    const row = item.sourceId === undefined ? undefined : rows.get(item.sourceId)
    if (!row || getRecord(uid, item.src, item.id) !== null) return true
    if (!isConfirmedRow(rows, item.sourceId as string)) return true
    if (docContent(row) !== projectContent(item.project, item.sprints)) return true
    if (atPhase || !isOnPage(uid, item.src, item.id)) removeUnsent(uid, item.id)
    return false
  })
}

/** Step 4. */
function toCandidates(uid: string, items: Item[], found: Map<string, Recognition>): Candidate[] {
  const dismissed = getDismissed(uid)
  const out: Candidate[] = []
  for (const item of items) {
    const key = candidateKey(item.src, item.id)
    if (pendingForAnyUid(item.src, item.id)) continue
    const rec = getRecord(uid, item.src, item.id)
    if (rec && rec.state !== 'kept') continue
    if (rec?.state === 'kept' && rec.fp === item.fp) continue
    const recognition = rec ? undefined : found.get(key)
    if (recognition?.kind === 'recognised') continue
    const mayAlready = recognition?.kind === 'may'
    const isDismissed = dismissed.has(key)
    out.push({ ...item, key, mayAlready, dismissed: isDismissed, counted: !mayAlready && !isDismissed })
  }
  return out
}

/** Steps 1–4, synchronously: the caller holds the account lock. Only the phase passes `atPhase`. */
function listCandidatesLocked(uid: string, rows: AccountRows, now: number, atPhase: boolean): Listing {
  const first = localItems()
  const found = recordRecognised(uid, first.items, rows, first.originRef, now, atPhase)
  const pending = resolveRecords(uid, now, atPhase)
  const legacy = identifyLegacy(uid, rows, atPhase)
  const local = localItems() // again: step 2 may have removed items (at the phase)
  const unsent = unsentItems(uid)
  const held = identifyUnsent(uid, unsent.items, rows, atPhase)
  const candidates = toCandidates(uid, [...local.items, ...held, ...legacyItemsFrom(legacy.kept)], found)
  return {
    candidates,
    counted: candidates.filter((c) => c.counted).length,
    pending,
    unreadable: local.unreadable + unsent.unreadable + legacy.unreadable,
  }
}

/**
 * A candidate listing after the phase (each snapshot, after a move, after Close, after a dismissal), under the lock. It
 * resolves no record (step 2), and writes none for an item this page is moving or showing on its result screen.
 */
export function listCandidates(uid: string, rows: AccountRows, now: number = Date.now()): Promise<Listing> {
  return withAccountLock(uid, () => listCandidatesLocked(uid, rows, now, false))
}

/**
 * D10 (K2, R5), FC's tightening (Step 1 §3.3 item 5): `oldMode` is consumed at the first signed-in settle after the
 * boot marker exists, whether or not the offer opens; never with an invitation token waiting (neither opened nor
 * consumed) or without the marker. It opens only if `oldMode` was `local-signed-in`, this account settled by restoring
 * with the boot hint, and something can be offered (a counted candidate, or a held item not dismissed).
 */
function d10(input: PhaseInput, candidates: readonly Candidate[]): 'd10' | null {
  if (lsGet(BOOT_KEY) === null || input.inviteTokenPresent || lsGet(OLD_MODE_KEY) === null) return null
  const oldMode = readOldMode()
  lsRemove(OLD_MODE_KEY)
  if (oldMode !== 'local-signed-in' || !input.settledByRestoreWithHint) return null
  return candidates.some((c) => c.counted || (c.src !== 'local' && !c.dismissed)) ? 'd10' : null
}

/** The per-account phase, once per settle, after the account's first load succeeded. */
export function runPerAccountPhase(input: PhaseInput): Promise<PhaseResult> {
  const { uid } = input
  return withAccountLock(uid, () => {
    const listing = listCandidatesLocked(uid, input.rows, input.now ?? Date.now(), true)
    const openOffer = d10(input, listing.candidates)
    forgetMigrationIds(uid)
    return { ...listing, openOffer }
  })
}
