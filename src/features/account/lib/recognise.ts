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
 * Anything else stays a candidate.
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

export function recognise(
  uid: string, project: Project, sprints: readonly Sprint[], rows: AccountRows, originRef: string,
): Recognition {
  const content = projectContent(project, sprints)
  const equal = (row: Record<string, unknown>) => docContent(row) === content
  const owned = (row: Record<string, unknown> | undefined): row is Record<string, unknown> => row?.owner === uid

  const same = rows.get(project.id)
  if (same && equal(same)) return { kind: 'recognised', accountId: project.id }
  if (owned(same)) return { kind: 'may' }

  const mapped = mappedId(uid, project.id)
  const mappedRow = mapped === null ? undefined : rows.get(mapped)
  if (mapped !== null && owned(mappedRow)) return equal(mappedRow) ? { kind: 'recognised', accountId: mapped } : { kind: 'may' }

  if (originRef === '') return null
  let may = false
  for (const [id, row] of rows) {
    if (!owned(row) || row.createdAt !== project.createdAt || row._originRef !== originRef || row.name !== project.name) continue
    if (equal(row)) return { kind: 'recognised', accountId: id }
    may = true
  }
  return may ? { kind: 'may' } : null
}

/**
 * `spert-migration-ids` is read, never written (Step 1 §3.5). Once a uid has had its per-account phase its entry has
 * done its work (what it recognised now has a `kept` record), so the entry goes, and the key with the last one.
 */
export function forgetMigrationIds(uid: string): void {
  const all = migrationIds()
  if (!Object.prototype.hasOwnProperty.call(all, uid)) return
  delete all[uid]
  if (Object.keys(all).length === 0) lsRemove(LEGACY_MIGRATION_IDS_KEY)
  else lsSetJSON(LEGACY_MIGRATION_IDS_KEY, all)
}
