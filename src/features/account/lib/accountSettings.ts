// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { FieldPath } from 'firebase/firestore'
import { buildProjectPrefsWrite } from '@/shared/firebase/firestore-driver'
import { MAX_PROJECT_PREFS, type ProjectPref, type ProjectPrefField } from '@/shared/lib/project-prefs'

/**
 * What a ticked move writes to the account's settings document (ACCT26 BUILD-SPEC §7; D24 W-Q2, W-Q4, F6, P7), built
 * from a FRESH server read of that document (`fresh`), so a field filled by an earlier write is never replaced. One
 * masked write per moved project:
 *
 * - its tile colour and archive under its new id, unless the account's map already holds 1,000 entries (P7: the move
 *   goes ahead, and the result screen says so with W-2);
 * - F6: its new id appended to `projectOrder`, which is seeded with the order shown now if the account has none.
 *   Nothing else writes the order at a settle (I12);
 * - W-Q4 (C2-10): each of the seven settings the account document LACKS, from this browser's own settings record.
 *
 * A move never writes Export Attribution (`exportName`, `exportId`): D24 W-Q2 as amended on 2026-12-11. Only the
 * first settle fills an empty account attribution, from the person's own old cloud-mode store (`attributionFill`,
 * `settle.ts`).
 */

export interface MaskedWrite { payload: Record<string, unknown>; mask: FieldPath[] }
export interface MoveSettingsWrite extends MaskedWrite { prefsRefused: boolean }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const isNumbers = (v: unknown) => Array.isArray(v) && v.every((x) => typeof x === 'number')
export const isStrings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string')

/** The seven ordinary settings and the shape a browser value must have to fill one. */
export const FILLABLE: Record<string, (v: unknown) => boolean> = {
  autoRecalculate: (v) => typeof v === 'boolean',
  trialCount: (v) => typeof v === 'number' && Number.isFinite(v),
  defaultChartFontSize: (v) => typeof v === 'string',
  defaultCustomPercentile: (v) => typeof v === 'number' && Number.isFinite(v),
  defaultCustomPercentile2: (v) => typeof v === 'number' && Number.isFinite(v),
  defaultResultsPercentiles: isNumbers,
  distributionsEnabled: isStrings,
}

export const ATTRIBUTION_FIELDS = ['exportName', 'exportId'] as const

const emptyText = (v: unknown) => typeof v !== 'string' || v === ''

function add(w: MaskedWrite, field: string, value: unknown): void {
  w.payload[field] = value
  w.mask.push(new FieldPath(field))
}

/** W-Q2 at the first settle: each EMPTY account attribution field filled from `source`, never replaced. */
export function attributionFill(fresh: Record<string, unknown>, source: Record<string, unknown> | null): MaskedWrite {
  const w: MaskedWrite = { payload: {}, mask: [] }
  for (const f of ATTRIBUTION_FIELDS) {
    if (emptyText(fresh[f]) && !emptyText(source?.[f])) add(w, f, source?.[f])
  }
  return w
}

/** The project's colour and archive under its new id; false when the account's 1,000-entry cap refuses it (P7). */
function addPref(w: MaskedWrite, fresh: Record<string, unknown>, newId: string, pref: ProjectPref): boolean {
  const held = isObj(fresh.projectPrefs) ? fresh.projectPrefs : {}
  if (Object.keys(held).length >= MAX_PROJECT_PREFS && !Object.prototype.hasOwnProperty.call(held, newId)) return false
  const fields: ProjectPrefField[] = ['color', 'archived']
  const prefs = buildProjectPrefsWrite(fields.map((field) => ({ projectId: newId, field })), { [newId]: pref })
  if (prefs.mask.length > 0) {
    w.payload.projectPrefs = prefs.payload.projectPrefs
    w.mask.push(...prefs.mask)
  }
  return true
}

export function moveSettingsWrite(fresh: Record<string, unknown>, opts: {
  newId: string
  pref?: ProjectPref
  /** The account's projects in the order shown now (F6's seed). */
  shownOrder: readonly string[]
  /** This browser's own settings record (W-Q4; never its Export Attribution). */
  browser: Record<string, unknown> | null
}): MoveSettingsWrite {
  const w: MaskedWrite = { payload: {}, mask: [] }
  const prefsRefused = opts.pref ? !addPref(w, fresh, opts.newId, opts.pref) : false

  const base = isStrings(fresh.projectOrder) ? (fresh.projectOrder as string[]) : [...opts.shownOrder]
  add(w, 'projectOrder', [...base.filter((id) => id !== opts.newId), opts.newId])

  for (const [field, valid] of Object.entries(FILLABLE)) {
    if (Object.prototype.hasOwnProperty.call(fresh, field)) continue
    const v = opts.browser?.[field]
    if (valid(v)) add(w, field, v)
  }
  return { ...w, prefsRefused }
}
