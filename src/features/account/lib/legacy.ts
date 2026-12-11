// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import type { Project, Sprint } from '@/shared/types'
import type { ChangeLogEntry } from '@/shared/state/storage'
import type { ProjectPref } from '@/shared/lib/project-prefs'
import { normalizeUpdatedAt } from '@/shared/firebase/updated-at'
import { legacyPrefix, legacySeq, lsJSON, lsKeys, lsRemove, lsSetJSON } from './keys'
import type { LegacyRecord } from './persistTarget'
import { parseStoreState, prefOf, type BrowserData } from './browserStore'
import { docContent, projectContent, projectFingerprint } from './fingerprint'
import { isConfirmedRow, type AccountRows } from './accountRows'
import { matchedRows } from './recognise'
import { getRecord } from './records'
import { isOnPage } from './onResultScreen'

/**
 * Identifying an account's legacy records against that account (ACCT26 BUILD-SPEC §5; D24 W-Q1, F3, L2-05). A legacy
 * record (`spert_acct:legacy:{uid}:{at}`, or `…:{at}:{i}` when storage refused the copy and the store was moved one
 * project at a time, FX14, or when `{at}` already held another record, FX21) is a cloud-mode store of THIS uid moved aside (by the decision, `origin: 'boot'`, or by the
 * router, `'later'`). It is read only for its own uid, never shown signed out, and never becomes the browser's own (I3,
 * F1).
 *
 * Over every record of the uid, ONE ROW PER PROJECT ID, the latest record's `at` winning (L2-05); older copies of that
 * id share the winner's fate. Each goes through the recogniser (K4, FX7) against the latest raw rows the account can
 * read: the account row is the one with the same id (owned or member: the cached copy of that very document), else
 * the owned rows the recogniser's rungs (b) and (c) name (`matchedRows`: a v0.55.1 upload that re-id'd the project).
 * Only a SERVER-CONFIRMED row (`accountRows.ts`, FX13) can drop a legacy row; a row carrying this client's own pending
 * write never does.
 *
 * | Account row | Result |
 * |---|---|
 * | equal content (a confirmed row) | dropped (identified copy) |
 * | differs, evidence of newer work (against every confirmed row the rungs name) | kept, offered, counted; labelled W-3 |
 * | differs, no evidence (against one confirmed row) | dropped (as v0.55.1 does) |
 * | only rows with a pending write of this client (FX13) | kept, offered, counted; labelled W-3 |
 * | none | kept, offered, counted; "Saved here while you were signed in" |
 * | unreadable | neither listed nor counted; left in its record |
 *
 * Rungs (b) and (c) are not tried for a row with an upload record of this uid (a move of it named a new document the
 * rungs would find), nor, after the per-account phase, for a row this page is moving or showing on its result screen
 * (`onResultScreen.ts`, FX2): the person's choice at Close decides what happens to it.
 *
 * Evidence of newer work (W-Q1): a sprint id the account row lacks, or a sprint's or the project's `updatedAt` later
 * than the account row's. A missing or unparseable time is no evidence.
 *
 * A record with no row left is removed, once its `settingsRaw` has been consumed by W-Q2 (`prefsOnly`: what is left of
 * it is the tile colours and archives of its held rows, which travel with their row).
 */

export interface LegacyItem {
  id: string
  name: string
  project: Project
  sprints: Sprint[]
  fp: string
  /** `differs`: has changes that aren't in the account (W-3); `absent`: no account row (saved here while signed in). */
  label: 'differs' | 'absent'
  originRef: string
  changeLog: ChangeLogEntry[]
  pref?: ProjectPref
}

/** A record as stored, with `prefsOnly` once W-Q2 has consumed its settings. */
export type StoredLegacyRecord = LegacyRecord & { prefsOnly?: true }

interface Parsed { key: string; rec: StoredLegacyRecord; env: Record<string, unknown>; state: Record<string, unknown>; data: BrowserData }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

function parseRecord(key: string): Parsed | null {
  const rec = lsJSON<StoredLegacyRecord>(key)
  if (!isObj(rec) || typeof rec.raw !== 'string' || typeof rec.at !== 'number') return null
  try {
    const env = JSON.parse(rec.raw) as unknown
    if (!isObj(env)) return null
    const state = isObj(env.state) ? env.state : {}
    return { key, rec, env, state, data: parseStoreState(state) }
  } catch {
    return null
  }
}

/**
 * This uid's readable records, oldest first; the unreadable ones are counted and left alone (P6, I1). Records of one
 * millisecond (a move made one project at a time, FX14; a copy that found `{at}` taken, FX21) are ordered by their key's index, as they were written.
 */
export function readLegacyRecords(uid: string): { records: Parsed[]; unreadable: number } {
  const records: Parsed[] = []
  let unreadable = 0
  for (const key of lsKeys(legacyPrefix(uid))) {
    const p = parseRecord(key)
    if (p) records.push(p)
    else unreadable++
  }
  records.sort((a, b) => a.rec.at - b.rec.at || legacySeq(uid, a.key) - legacySeq(uid, b.key))
  return { records, unreadable }
}

const settingsOf = (p: Parsed): Record<string, unknown> | null => {
  if (typeof p.rec.settingsRaw !== 'string') return null
  try {
    const v = JSON.parse(p.rec.settingsRaw) as unknown
    return isObj(v) && isObj(v.state) ? v.state : null
  } catch {
    return null
  }
}

/** L2-05: one row per project id, the latest record winning. */
function latestRows(records: Parsed[]): Map<string, LegacyItem> {
  const out = new Map<string, LegacyItem>()
  for (const p of records) {
    for (const project of p.data.projects) {
      const sprints = p.data.sprints.filter((s) => s.projectId === project.id)
      out.set(project.id, {
        id: project.id, name: project.name, project, sprints, fp: projectFingerprint(project, sprints), label: 'absent',
        originRef: p.data.originRef, changeLog: p.data.changeLog, pref: prefOf(settingsOf(p), project.id),
      })
    }
  }
  return out
}

const timeOf = (v: unknown): number => {
  const iso = normalizeUpdatedAt(v)
  return iso === undefined ? NaN : Date.parse(iso)
}
const later = (a: unknown, b: unknown): boolean => {
  const x = timeOf(a)
  const y = timeOf(b)
  return Number.isFinite(x) && Number.isFinite(y) && x > y
}

/** W-Q1's evidence of newer work in the legacy copy than in the account row. */
export function hasNewerWork(project: Project, sprints: readonly Sprint[], row: Record<string, unknown>): boolean {
  const rowSprints = new Map<unknown, Record<string, unknown>>()
  for (const s of Array.isArray(row.sprints) ? row.sprints : []) if (isObj(s)) rowSprints.set(s.id, s)
  for (const s of sprints) {
    const r = rowSprints.get(s.id)
    if (!r) return true
    if (later(s.updatedAt, r.updatedAt)) return true
  }
  return later(project.updatedAt, row.updatedAt)
}

/** Writes `p` back with project `id` (and its sprints and tile colour) removed; removes it when nothing is left. */
function dropFromRecord(p: Parsed, id: string): void {
  const projects = (Array.isArray(p.state.projects) ? p.state.projects : []).filter((x) => !(isObj(x) && x.id === id))
  const sprints = (Array.isArray(p.state.sprints) ? p.state.sprints : []).filter((s) => !(isObj(s) && s.projectId === id))
  p.state = { ...p.state, projects, sprints }
  p.rec = { ...p.rec, raw: JSON.stringify({ ...p.env, state: p.state }) }
  if (p.rec.prefsOnly && typeof p.rec.settingsRaw === 'string') {
    const st = settingsOf(p)
    const prefs = isObj(st?.projectPrefs) ? { ...st.projectPrefs } : {}
    delete prefs[id]
    p.rec = { ...p.rec, settingsRaw: JSON.stringify({ state: { projectPrefs: prefs } }) }
  }
  saveOrRemove(p)
}

function saveOrRemove(p: Parsed): void {
  const empty = (Array.isArray(p.state.projects) ? p.state.projects : []).length === 0
  if (empty && (p.rec.settingsRaw === undefined || p.rec.prefsOnly)) lsRemove(p.key)
  else lsSetJSON(p.key, p.rec)
}

/** Removes every copy of project `id` from this uid's records (identified, or moved into the account). */
export function removeLegacyRow(uid: string, id: string): void {
  for (const p of readLegacyRecords(uid).records) {
    if (p.data.projects.some((x) => x.id === id)) dropFromRecord(p, id)
  }
}

/** One legacy row (the latest copy), whatever its verdict: the move reads it. */
export function readLegacyItem(uid: string, id: string): LegacyItem | null {
  return latestRows(readLegacyRecords(uid).records).get(id) ?? null
}

/** The account rows (by id) a legacy row is identified against: its own id's, else the rows rungs (b) and (c) name. */
function accountRowsFor(uid: string, item: LegacyItem, rows: AccountRows, atPhase: boolean): [string, Record<string, unknown>][] {
  const same = rows.get(item.id)
  if (same) return [[item.id, same]]
  if (getRecord(uid, 'legacy', item.id) !== null || (!atPhase && isOnPage(uid, 'legacy', item.id))) return []
  return matchedRows(uid, item.project, rows, item.originRef)
}

/**
 * Identifies this uid's legacy rows against `rows` (BUILD-SPEC §5; K4, FX7): drops the identified ones from their
 * records and returns the kept ones. Run under the account lock, at every candidate listing; only the per-account
 * phase passes `atPhase`.
 */
export function identifyLegacy(uid: string, rows: AccountRows, atPhase = false): { kept: LegacyItem[]; unreadable: number } {
  const { records, unreadable } = readLegacyRecords(uid)
  const kept: LegacyItem[] = []
  for (const item of latestRows(records).values()) {
    const against = accountRowsFor(uid, item, rows, atPhase)
    if (against.length === 0) {
      kept.push({ ...item, label: 'absent' })
      continue
    }
    const content = projectContent(item.project, item.sprints)
    // FX13: only a server-confirmed row covers (and so drops) a legacy row; one carrying this client's pending write
    // leaves it kept, labelled W-3, until a confirmed row identifies it.
    const covered = against.some(([id, row]) =>
      isConfirmedRow(rows, id) && (docContent(row) === content || !hasNewerWork(item.project, item.sprints, row)))
    if (!covered) {
      kept.push({ ...item, label: 'differs' })
      continue
    }
    removeLegacyRow(uid, item.id)
  }
  // A record whose rows were all unreadable-free and dropped is gone; one left empty earlier (settings awaiting W-Q2)
  // is removed once consumed (`consumeLegacySettings`).
  return { kept, unreadable: unreadable + records.reduce((n, p) => n + p.data.unreadable, 0) }
}

/**
 * W-Q2: Export Attribution held in this uid's `origin: 'boot'` records whose settings are not yet consumed, and only
 * those the decision made with this uid's session live (`live: true`: auth's first report in that page named it,
 * FX18). A record without it (decided at no report or another uid's, or written before `live` was recorded) fills
 * nothing; its attribution is removed with the rest of its settings by `consumeLegacySettings`.
 */
export function heldAttribution(uid: string): { exportName: string; exportId: string } {
  let exportName = ''
  let exportId = ''
  for (const p of readLegacyRecords(uid).records) {
    if (p.rec.origin !== 'boot' || p.rec.live !== true || p.rec.prefsOnly) continue
    const st = settingsOf(p)
    if (typeof st?.exportName === 'string' && st.exportName !== '') exportName = st.exportName
    if (typeof st?.exportId === 'string' && st.exportId !== '') exportId = st.exportId
  }
  return { exportName, exportId }
}

/**
 * After W-Q2's fill: every record of this uid keeps, of its settings, only the tile colours and archives of the rows
 * it still holds (they travel with their row); the attribution, the seven fields and the other entries are removed.
 * A record left with no row is removed.
 */
export function consumeLegacySettings(uid: string): void {
  for (const p of readLegacyRecords(uid).records) {
    if (p.rec.prefsOnly || p.rec.settingsRaw === undefined) continue
    const prefs: Record<string, ProjectPref> = {}
    for (const project of p.data.projects) {
      const pref = prefOf(settingsOf(p), project.id)
      if (pref) prefs[project.id] = pref
    }
    p.rec = { ...p.rec, settingsRaw: JSON.stringify({ state: { projectPrefs: prefs } }), prefsOnly: true }
    saveOrRemove(p)
  }
}
