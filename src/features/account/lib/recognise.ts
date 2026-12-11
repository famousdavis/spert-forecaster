// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import type { Project, Sprint } from '@/shared/types'
import { LEGACY_MIGRATION_IDS_KEY, lsJSON, lsRemove, lsSetJSON } from './keys'
import { docContent, projectContent } from './fingerprint'
import type { AccountRows } from './accountRows'

/**
 * The recogniser (ACCT26 BUILD-SPEC §6; L-03, F3): is a browser project already in the account, as an earlier upload
 * (v0.42.1–v0.55.1) or a copy kept by one? Run at EVERY candidate listing over the latest raw rows (the first load and
 * each snapshot), so a project an old tab writes back after a move is found again (C-07).
 *
 * - (a) a row with the same id: equal content (any readable row, owned or member: F3) → recognised; owned and
 *   different → "May already be in your account". A member row that differs is no rung (the classroom case: students
 *   who import one class file share ids).
 * - (b) `spert-migration-ids[uid][id]` names an owned row: equal → recognised, else "may".
 * - (c) an owned row with the same `createdAt`, `_originRef` (this browser's dataset) and name: equal → recognised,
 *   else "may".
 *
 * Anything else stays a candidate. Held items go through it too (K4): legacy rows are identified against the rows these
 * rungs name (`legacy.ts`, FX7), and a held unsent change against its own account item, rung (a) (`perAccount.ts`,
 * FX8).
 */

export type Recognition = { kind: 'recognised'; accountId: string } | { kind: 'may' } | null

type MigrationIds = Record<string, Record<string, unknown>>

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

function migrationIds(): MigrationIds {
  const v = lsJSON<unknown>(LEGACY_MIGRATION_IDS_KEY)
  return isObj(v) ? (v as MigrationIds) : {}
}

function mappedId(uid: string, id: string): string | null {
  const forUid = migrationIds()[uid]
  if (!isObj(forUid) || !Object.prototype.hasOwnProperty.call(forUid, id)) return null
  const v = forUid[id]
  return typeof v === 'string' && v !== '' ? v : null
}

const isOwned = (uid: string, row: Record<string, unknown> | undefined): row is Record<string, unknown> => row?.owner === uid

/**
 * Rungs (b) and (c): the owned rows they name for a project, equal or not, in the order the rungs try them. (b)'s row
 * alone when the map names an owned one; else every row (c) names. Legacy rows are identified against these too
 * (`legacy.ts`, FX7).
 */
export function matchedRows(
  uid: string, project: Project, rows: AccountRows, originRef: string,
): [string, Record<string, unknown>][] {
  const mapped = mappedId(uid, project.id)
  const mappedRow = mapped === null ? undefined : rows.get(mapped)
  if (mapped !== null && isOwned(uid, mappedRow)) return [[mapped, mappedRow]]
  if (originRef === '') return []
  const out: [string, Record<string, unknown>][] = []
  for (const [id, row] of rows) {
    if (!isOwned(uid, row) || row.createdAt !== project.createdAt || row._originRef !== originRef || row.name !== project.name) continue
    out.push([id, row])
  }
  return out
}

export function recognise(
  uid: string, project: Project, sprints: readonly Sprint[], rows: AccountRows, originRef: string,
): Recognition {
  const content = projectContent(project, sprints)
  const equal = (row: Record<string, unknown>) => docContent(row) === content

  const same = rows.get(project.id)
  if (same && equal(same)) return { kind: 'recognised', accountId: project.id }
  if (isOwned(uid, same)) return { kind: 'may' }

  const matched = matchedRows(uid, project, rows, originRef)
  const hit = matched.find(([, row]) => equal(row))
  if (hit) return { kind: 'recognised', accountId: hit[0] }
  return matched.length > 0 ? { kind: 'may' } : null
}

/**
 * `spert-migration-ids` is read, never written (Step 1 §3.5). Once a uid has had its per-account phase its entry has
 * done its work (a browser project it recognised now has a `kept` record; a legacy row it named got its W-Q1 verdict then),
 * so the entry goes, and the key with the last one.
 */
export function forgetMigrationIds(uid: string): void {
  const all = migrationIds()
  if (!Object.prototype.hasOwnProperty.call(all, uid)) return
  delete all[uid]
  if (Object.keys(all).length === 0) lsRemove(LEGACY_MIGRATION_IDS_KEY)
  else lsSetJSON(LEGACY_MIGRATION_IDS_KEY, all)
}
