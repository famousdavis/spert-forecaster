// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import type { Project, Sprint } from '@/shared/types'
import {
  DISMISSED_PREFIX, MOVED_LINE_KEY, UNSENT_PREFIX, UPLOAD_PREFIX, lsJSON, lsKeys, lsRemove, lsSetJSON,
} from './keys'
import { readMovedLine } from './movedLine'
import { isReadableProject, prefOf } from './browserStore'
import type { ProjectPref } from '@/shared/lib/project-prefs'

/**
 * The account's records in this browser (ACCOUNT-CONTRACT §7.1, §7.4, §8.1; BUILD-SPEC §1): upload records, held
 * unsent changes, dismissals and the moved line. Every read checks the shape and treats anything else as absent; every
 * write reports whether storage took it. Nothing here touches Firestore.
 *
 * Sources (`src`): `local` (a project in `spert-data`), `unsent` (held unsent changes, `unsent:{uid}:{heldId}`),
 * `legacy` (a row of this account's legacy records, by project id). A candidate's key is `{src}:{id}`.
 */

export type UploadSource = 'local' | 'unsent' | 'legacy'
export type UploadState = 'pending' | 'moved' | 'kept'

/**
 * One browser item's upload to one account. A Forecaster project is ONE document (sprints are denormalised into it),
 * so the record holds no content (P1): a retry re-reads the browser item and creates only while it still matches `fp`.
 * - `accountId`: the id this browser minted for the account copy (for a recognised earlier upload: that row's id);
 * - `fp`: the item's fingerprint when the record was written, which is what the move sends;
 * - `name`: the item's name then, for a result line after the item is gone.
 */
export interface UploadRecord { accountId: string; at: number; fp: string; state: UploadState; name: string }
export interface ListedRecord { uid: string; src: UploadSource; id: string; rec: UploadRecord }

const SOURCES: readonly UploadSource[] = ['local', 'unsent', 'legacy']
const isSource = (v: unknown): v is UploadSource => typeof v === 'string' && (SOURCES as readonly string[]).includes(v)
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

export const uploadPrefix = (uid: string): string => `${UPLOAD_PREFIX}${uid}:`
export const uploadKey = (uid: string, src: UploadSource, id: string): string => `${uploadPrefix(uid)}${src}:${id}`
export const unsentPrefix = (uid: string): string => `${UNSENT_PREFIX}${uid}:`
export const dismissedKey = (uid: string): string => `${DISMISSED_PREFIX}${uid}`
export const candidateKey = (src: UploadSource, id: string): string => `${src}:${id}`

function asRecord(v: unknown): UploadRecord | null {
  if (!isObj(v)) return null
  const { accountId, at, fp, state, name } = v
  if (typeof accountId !== 'string' || accountId === '' || typeof at !== 'number' || typeof fp !== 'string') return null
  if (state !== 'pending' && state !== 'moved' && state !== 'kept') return null
  return { accountId, at, fp, state, name: typeof name === 'string' ? name : '' }
}

export function getRecord(uid: string, src: UploadSource, id: string): UploadRecord | null {
  return asRecord(lsJSON(uploadKey(uid, src, id)))
}

/** False when storage refused the write. */
export function putRecord(uid: string, src: UploadSource, id: string, rec: UploadRecord): boolean {
  return lsSetJSON(uploadKey(uid, src, id), rec)
}

export function removeRecord(uid: string, src: UploadSource, id: string): void {
  lsRemove(uploadKey(uid, src, id))
}

/** `{uid}:{src}:{id}` after the prefix: a Firebase uid holds no colon and `src` is one of three words; the id may. */
function parseUploadKey(key: string): { uid: string; src: UploadSource; id: string } | null {
  const rest = key.slice(UPLOAD_PREFIX.length)
  const a = rest.indexOf(':')
  const b = a < 0 ? -1 : rest.indexOf(':', a + 1)
  if (a <= 0 || b < 0) return null
  const src = rest.slice(a + 1, b)
  const id = rest.slice(b + 1)
  return isSource(src) && id !== '' ? { uid: rest.slice(0, a), src, id } : null
}

function listUnder(prefix: string): ListedRecord[] {
  const out: ListedRecord[] = []
  for (const key of lsKeys(prefix)) {
    const parsed = parseUploadKey(key)
    const rec = parsed && asRecord(lsJSON(key))
    if (parsed && rec) out.push({ ...parsed, rec })
  }
  return out
}

/** This account's readable upload records. Never another account's. */
export function listRecords(uid: string): ListedRecord[] {
  return listUnder(uploadPrefix(uid)).filter((r) => r.uid === uid)
}

/** Every account's readable upload records (P5, and the kept-copy marker signed out). */
export function listAllRecords(): ListedRecord[] {
  return listUnder(UPLOAD_PREFIX)
}

/** K4 (C4): a `pending` record of ANY account excludes the item from every candidate list. */
export function pendingForAnyUid(src: UploadSource, id: string): boolean {
  return listAllRecords().some((r) => r.src === src && r.id === id && r.rec.state === 'pending')
}

// ── Held unsent changes (§8.1, D12) ──────────────────────────────────────────────────────────────────────────────

/** As `sessionSteps.ts` holds them: the whole project and its sprints, from the page's memory. */
export interface HeldUnsent {
  sourceId: string; name: string; shared: boolean; heldAt: number; project: Project; sprints: Sprint[]
  /** Its colour and archive in the account at the hold (contract §3.4), read as `prefOf` reads a settings record. */
  pref?: ProjectPref
}

function asUnsent(v: unknown): HeldUnsent | null {
  if (!isObj(v) || !isReadableProject(v.project)) return null
  const { sourceId, name, shared, heldAt } = v
  if (typeof sourceId !== 'string' || typeof shared !== 'boolean' || typeof heldAt !== 'number') return null
  const sprints = (Array.isArray(v.sprints) ? v.sprints : []).filter(
    (s): s is Sprint => isObj(s) && typeof s.id === 'string',
  )
  const pref = prefOf({ projectPrefs: { [v.project.id]: v.pref } }, v.project.id)
  return { sourceId, name: typeof name === 'string' ? name : '', shared, heldAt, project: v.project, sprints, ...(pref ? { pref } : {}) }
}

export function getUnsent(uid: string, heldId: string): HeldUnsent | null {
  return asUnsent(lsJSON(`${unsentPrefix(uid)}${heldId}`))
}

/** This account's held changes: the readable ones, and how many could not be read (P6: never listed). */
export function listUnsent(uid: string): { items: { heldId: string; rec: HeldUnsent }[]; unreadable: number } {
  const prefix = unsentPrefix(uid)
  const items: { heldId: string; rec: HeldUnsent }[] = []
  let unreadable = 0
  for (const key of lsKeys(prefix)) {
    const rec = asUnsent(lsJSON(key))
    if (rec) items.push({ heldId: key.slice(prefix.length), rec })
    else unreadable++
  }
  return { items, unreadable }
}

export function removeUnsent(uid: string, heldId: string): void {
  lsRemove(`${unsentPrefix(uid)}${heldId}`)
}

// ── Dismissals and the moved line ────────────────────────────────────────────────────────────────────────────────

export function getDismissed(uid: string): Set<string> {
  const v = lsJSON<unknown>(dismissedKey(uid))
  return new Set(Array.isArray(v) ? v.filter((k): k is string => typeof k === 'string') : [])
}

/** "Don't show again for these". False if storage refused. */
export function addDismissed(uid: string, keys: readonly string[]): boolean {
  const all = getDismissed(uid)
  keys.forEach((k) => all.add(k))
  return lsSetJSON(dismissedKey(uid), [...all])
}

/**
 * `n` projects were moved out of this browser (§7.4, P3, C5): a line not yet dismissed is added to, dated by the latest
 * move. It names no project and no account.
 */
export function addMovedLine(n: number, now: number = Date.now()): boolean {
  if (!Number.isInteger(n) || n < 1) return true
  const prev = readMovedLine()
  return lsSetJSON(MOVED_LINE_KEY, { n: (prev?.n ?? 0) + n, at: now })
}

/** This browser's projects kept as copies after a move into an account (§7.4): the tile's marker, signed out. */
export function keptCopyIds(): Set<string> {
  return new Set(listAllRecords().filter((r) => r.src === 'local' && r.rec.state === 'kept').map((r) => r.id))
}
