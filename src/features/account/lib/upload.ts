// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { doc, getDocFromServer, setDoc } from 'firebase/firestore'
import { db } from '@/shared/firebase/config'
import { COLLECTIONS, type FirestoreProjectDoc } from '@/shared/firebase/types'
import { saveProjectImmediate } from '@/shared/firebase/firestore-driver'
import { projectToFirestoreDoc } from '@/shared/firebase/firestore-converters'
import { isPermissionDenied } from '@/shared/firebase/firestore-errors'
import { appendChangeLogEntry } from '@/shared/state/storage'
import { useProjectStore } from '@/shared/state/project-store'
import { REASON_FAILED, REASON_UNREACHABLE, REASON_UNREADABLE } from '@/shared/lib/spert-account'
import { readBrowserSettings } from './browserStore'
import { moveSettingsWrite, type MaskedWrite } from './accountSettings'
import { noteAccountSettingsWritten } from './accountSettingsRead'
import { readItem, removeItem, type Item } from './items'
import { withAccountLock } from './lock'
import { holdOnPage, releaseFromPage } from './onResultScreen'
import { addMovedLine, candidateKey, getRecord, listRecords, putRecord, removeRecord, type UploadRecord, type UploadSource } from './records'
import { SESSION_ENDED, currentSessionEnd, sessionGeneration, untilSessionEnds } from './sessionEnd'

/**
 * The move into the account (ACCOUNT-CONTRACT §7.1, §7.3, §7.4; D6, D9, D21; Step 1 §3.6). One project at a time, each
 * under the account's lock, every network wait raced against the session's end (K3: an ended instance's write never
 * settles, and the lock is origin-wide):
 *
 * 1. The record, re-read: `pending` → resume its account id; an unchanged `kept` → skipped; an unchanged `moved` →
 *    already moved. Otherwise a `pending` record with a new id from `crypto.randomUUID()`, BEFORE anything is sent.
 * 2. `getDocFromServer(accountId)`: refused (`permission-denied`, as the rules refuse a get of a missing document) or
 *    absent → create, only if the item still matches the record's fingerprint (P1), else the record goes and the item
 *    stays a candidate. Found → an earlier attempt's create landed: never a second create (I7). Any other error → the
 *    record stays `pending`, "couldn't reach your account".
 * 3. The create: a NEW document (D9, I5) through `projectToFirestoreDoc` (exactly the sixteen allowlisted keys), owner
 *    this uid, new sprint ids, the item's `_originRef`, and its `_changeLog` plus the `cloud-migration` import entry
 *    naming the browser id (W-Q3). Registered as a `move`, never holdable (I7).
 * 4. One masked settings write after a fresh server read (`accountSettings.ts`): colour and archive (P7), order (F6),
 *    W-Q4's fills (never Export Attribution: W-Q2 as amended).
 * 5. `moved`. Nothing leaves this browser here: the result screen's Close removes each moved item only on a
 *    fingerprint match (R1), or keeps it ("Keep a copy in this browser"). Until Close no later listing resolves the
 *    record or writes one for an item of this move (`onResultScreen.ts`, FX2); a page that dies, or a session that
 *    ends, on the result screen leaves the `moved` record for the next per-account phase, which removes the copy on a
 *    fingerprint match. A resumed move (P1's retry, below) has no result screen: the retry resolves it (D21).
 */

export type MoveResult =
  | { status: 'moved'; src: UploadSource; id: string; key: string; name: string; accountId: string; prefsRefused: boolean }
  | { status: 'skipped'; src: UploadSource; id: string; key: string; name: string; why: 'kept-unchanged' | 'changed-since-attempt' }
  | { status: 'failed'; src: UploadSource; id: string; key: string; name: string; reason: string }

export interface MoveOptions {
  now?: () => number
  mintId?: () => string
  /** The account's projects in the order shown now (F6's seed). */
  shownOrder?: () => string[]
}

interface Ctx {
  uid: string
  now: () => number
  mintId: () => string
  shownOrder: () => string[]
  gen: number
  end: Promise<void>
}
type Base = { src: UploadSource; id: string; key: string; name: string }

const failed = (b: Base, reason: string): MoveResult => ({ status: 'failed', ...b, reason })
const codeOf = (e: unknown): string => {
  const c = (e as { code?: unknown } | null)?.code
  return typeof c === 'string' ? c : ''
}

function requireDb() {
  if (!db) throw Object.assign(new Error('Firestore not available'), { code: 'unavailable' })
  return db
}

/** Step 3's document. Exported for tests. */
export function accountDoc(uid: string, item: Item, accountId: string, mintId: () => string): FirestoreProjectDoc {
  const sprints = item.sprints.map((s) => ({ ...s, id: mintId(), projectId: accountId }))
  const changeLog = appendChangeLogEntry(item.changeLog, { op: 'import', entity: 'dataset', source: 'cloud-migration', id: item.id })
  return projectToFirestoreDoc({ ...item.project, id: accountId }, sprints, uid, undefined, item.originRef || undefined, changeLog)
}

/** Step 1. */
function claimRecord(ctx: Ctx, b: Base, item: Item): { rec: UploadRecord } | { result: MoveResult } {
  const rec = getRecord(ctx.uid, b.src, b.id)
  if (rec?.state === 'pending') return { rec }
  if (rec?.state === 'kept' && rec.fp === item.fp) return { result: { status: 'skipped', ...b, why: 'kept-unchanged' } }
  if (rec?.state === 'moved' && rec.fp === item.fp) return { result: { status: 'moved', ...b, accountId: rec.accountId, prefsRefused: false } }
  const fresh: UploadRecord = { accountId: ctx.mintId(), at: ctx.now(), fp: item.fp, state: 'pending', name: b.name }
  return putRecord(ctx.uid, b.src, b.id, fresh) ? { rec: fresh } : { result: failed(b, REASON_FAILED) }
}

/** Step 2 and 3: 'ready' once the account copy exists (created now or earlier). */
async function ensureCreated(ctx: Ctx, b: Base, item: Item, rec: UploadRecord): Promise<'ready' | MoveResult> {
  try {
    const snap = await untilSessionEnds(getDocFromServer(doc(requireDb(), COLLECTIONS.projects, rec.accountId)), ctx.end)
    if (snap === SESSION_ENDED) return failed(b, REASON_UNREACHABLE)
    if (snap.exists()) return 'ready'
  } catch (e) {
    if (!isPermissionDenied(e)) return failed(b, REASON_UNREACHABLE)
  }
  if (item.fp !== rec.fp) {
    removeRecord(ctx.uid, b.src, b.id) // P1: nothing in the account, and the item changed since: a candidate again
    return { status: 'skipped', ...b, why: 'changed-since-attempt' }
  }
  try {
    const data = accountDoc(ctx.uid, item, rec.accountId, ctx.mintId)
    const wrote = await untilSessionEnds(saveProjectImmediate(rec.accountId, data, { move: true }), ctx.end)
    // The session ended first: the create may still land, so the record stays `pending` and the retry's read decides.
    return wrote === SESSION_ENDED ? failed(b, REASON_UNREACHABLE) : 'ready'
  } catch (e) {
    const refused = isPermissionDenied(e) || codeOf(e) === 'invalid-argument'
    if (refused) removeRecord(ctx.uid, b.src, b.id) // nothing landed: nothing blocks the item elsewhere (K4)
    return failed(b, refused ? REASON_FAILED : REASON_UNREACHABLE)
  }
}

/** One masked settings write, raced against the session's end. */
export async function writeSettingsMasked(uid: string, w: MaskedWrite, end: Promise<void>): Promise<'ok' | typeof SESSION_ENDED> {
  if (w.mask.length === 0) return 'ok'
  const wrote = await untilSessionEnds(setDoc(doc(requireDb(), COLLECTIONS.settings, uid), w.payload, { mergeFields: w.mask }), end)
  if (wrote === SESSION_ENDED) return SESSION_ENDED
  // What the page shows follows the account's settings (BUILD-SPEC §7): a fill, a moved colour, the order.
  noteAccountSettingsWritten(uid, w.payload)
  return 'ok'
}

/** A fresh server read of the account's settings document (`{}` when it has none). */
export async function readSettingsFromServer(end: Promise<void>, uid: string): Promise<Record<string, unknown> | typeof SESSION_ENDED> {
  const snap = await untilSessionEnds(getDocFromServer(doc(requireDb(), COLLECTIONS.settings, uid)), end)
  if (snap === SESSION_ENDED) return SESSION_ENDED
  return snap.exists() ? (snap.data() as Record<string, unknown>) : {}
}

/** Step 4: the prefs cap's refusal is reported, never a failure (P7). */
async function writeSettings(ctx: Ctx, item: Item, accountId: string): Promise<{ prefsRefused: boolean } | string> {
  try {
    const fresh = await readSettingsFromServer(ctx.end, ctx.uid)
    if (fresh === SESSION_ENDED) return REASON_UNREACHABLE
    const w = moveSettingsWrite(fresh, { newId: accountId, pref: item.pref, shownOrder: ctx.shownOrder(), browser: readBrowserSettings() })
    if ((await writeSettingsMasked(ctx.uid, w, ctx.end)) === SESSION_ENDED) return REASON_UNREACHABLE
    return { prefsRefused: w.prefsRefused }
  } catch (e) {
    return isPermissionDenied(e) ? REASON_FAILED : REASON_UNREACHABLE
  }
}

async function moveOne(ctx: Ctx, src: UploadSource, id: string): Promise<MoveResult> {
  const item = readItem(ctx.uid, src, id)
  const b: Base = { src, id, key: candidateKey(src, id), name: item?.name ?? getRecord(ctx.uid, src, id)?.name ?? '' }
  if (!item) return failed(b, REASON_UNREADABLE)
  // Its session ended while it waited for the lock: start nothing.
  if (sessionGeneration() !== ctx.gen) return failed(b, REASON_UNREACHABLE)
  const claimed = claimRecord(ctx, b, item)
  if ('result' in claimed) return claimed.result
  const { rec } = claimed
  const created = await ensureCreated(ctx, b, item, rec)
  if (created !== 'ready') return created
  const settings = await writeSettings(ctx, item, rec.accountId)
  if (typeof settings === 'string') return failed(b, settings)
  putRecord(ctx.uid, src, id, { ...rec, state: 'moved' })
  return { status: 'moved', ...b, accountId: rec.accountId, prefsRefused: settings.prefsRefused }
}

function context(uid: string, opts: MoveOptions): Ctx {
  return {
    uid,
    now: opts.now ?? Date.now,
    mintId: opts.mintId ?? (() => crypto.randomUUID()),
    shownOrder: opts.shownOrder ?? (() => useProjectStore.getState().projects.map((p) => p.id)),
    gen: sessionGeneration(),
    end: currentSessionEnd(),
  }
}

/**
 * Moves the ticked items, in the order given, one at a time, each under the lock. They are held on this page's result
 * screen from now until `closeResult` (FX2).
 */
export async function moveItems(uid: string, items: readonly { src: UploadSource; id: string }[], opts: MoveOptions = {}): Promise<MoveResult[]> {
  const ctx = context(uid, opts)
  holdOnPage(uid, items)
  const results: MoveResult[] = []
  try {
    for (const { src, id } of items) results.push(await withAccountLock(uid, () => moveOne(ctx, src, id)))
  } catch (e) {
    releaseFromPage(uid, items) // no result screen will show
    throw e
  }
  return results
}

/**
 * D21: a resumed move has no result screen, so the retry that completes it resolves its record at once, under the
 * same lock: the browser copy goes ONLY on a fingerprint match (R1) and adds to the moved line; on a mismatch it stays,
 * a candidate again. The record goes either way; no copy is kept.
 */
function resolveResumed(uid: string, src: UploadSource, id: string): void {
  const rec = getRecord(uid, src, id)
  if (rec?.state !== 'moved') return
  const item = readItem(uid, src, id)
  removeRecord(uid, src, id)
  if (item && item.fp === rec.fp) {
    removeItem(uid, src, id)
    addMovedLine(1)
  }
}

/**
 * P1's retry of this uid's `pending` records (§7.1 Interruptions), after the per-account phase (outside its lock). A
 * record whose item is gone is dropped. A resumed move is resolved as it completes (`resolveResumed`, D21).
 */
export async function retryPendingMoves(uid: string, opts: MoveOptions = {}): Promise<MoveResult[]> {
  const ctx = context(uid, opts)
  const results: MoveResult[] = []
  for (const r of listRecords(uid)) {
    if (r.rec.state !== 'pending') continue
    const b: Base = { src: r.src, id: r.id, key: candidateKey(r.src, r.id), name: r.rec.name }
    results.push(await withAccountLock(uid, async (): Promise<MoveResult> => {
      if (getRecord(uid, r.src, r.id)?.state !== 'pending') return { status: 'skipped', ...b, why: 'changed-since-attempt' }
      if (!readItem(uid, r.src, r.id)) {
        removeRecord(uid, r.src, r.id)
        return failed(b, REASON_UNREADABLE)
      }
      const moved = await moveOne(ctx, r.src, r.id)
      if (moved.status === 'moved') resolveResumed(uid, r.src, r.id)
      return moved
    }))
  }
  return results
}

export interface CloseOutcome { removed: number; kept: number; stayed: number }

function closeOne(uid: string, r: Extract<MoveResult, { status: 'moved' }>, keep: boolean): keyof CloseOutcome | null {
  const rec = getRecord(uid, r.src, r.id)
  if (rec?.state !== 'moved') return null
  const item = readItem(uid, r.src, r.id)
  if (keep && item) {
    // §7.4: the record keeps the fingerprint of what the move sent, so an edit made during the move is a candidate.
    putRecord(uid, r.src, r.id, { ...rec, state: 'kept', at: Date.now() })
    return 'kept'
  }
  removeRecord(uid, r.src, r.id)
  if (!item) return null
  if (keep || item.fp !== rec.fp) return 'stayed' // edited since its move (R1): it stays, a candidate again
  removeItem(uid, r.src, r.id)
  return 'removed'
}

/**
 * The result screen's Close (§7.4). Each moved item leaves this browser ONLY on a fingerprint match (R1). With "Keep a
 * copy in this browser" ticked, each stays and its record becomes `kept`. Writes the moved line when any item left.
 * Then the items leave this page's result screen (FX2).
 */
export function closeResult(uid: string, results: readonly MoveResult[], keep: boolean): Promise<CloseOutcome> {
  return withAccountLock(uid, () => {
    const out: CloseOutcome = { removed: 0, kept: 0, stayed: 0 }
    try {
      for (const r of results) {
        if (r.status !== 'moved') continue
        const what = closeOne(uid, r, keep)
        if (what) out[what]++
      }
      if (out.removed > 0) addMovedLine(out.removed)
    } finally {
      releaseFromPage(uid, results)
    }
    return out
  })
}
