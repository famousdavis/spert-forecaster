// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import type { Project, Sprint, Milestone, ProductivityAdjustment } from '@/shared/types'
import type { ChangeLogEntry } from './storage'
import {
  STORY_MAP_MILESTONE_LIMIT,
  MILESTONE_CEILING,
  MAX_STRING_LENGTH,
  MAX_NUMERIC_VALUE,
  declaresStoryMapSource,
  declaresProjectSubsetExport,
} from './import-limits'
import { isValidIsoDate } from '@/shared/lib/dates'
import { UNTITLED, isWhitespaceOnly } from '@/shared/lib/untitled'

export interface ExportData {
  version: string
  exportedAt: string
  source?: string // e.g., 'spert-story-map' for Story Map exports
  projects: Project[]
  sprints: Sprint[]
  // Workspace reconciliation tokens (optional for backward compatibility)
  _originRef?: string
  _storageRef?: string
  _changeLog?: ChangeLogEntry[]
  _exportedBy?: string
  _exportedById?: string
}

// Validation constants. MAX_STRING_LENGTH and MAX_NUMERIC_VALUE live in
// import-limits.ts, where the forms and the export check read them too.
const MIN_SPRINT_NUMBER = 1
/** Also the cloud load's sprint-number rule (cloud-load-guard.ts). */
export const MAX_SPRINT_NUMBER = 10000
// The date rule (DATE_REGEX, MAX_ISO_DATE, isValidIsoDate) lives in
// src/shared/lib/dates.ts, where the sprint-date guard applies it too.

/**
 * Validate a number is finite and within bounds
 */
function isValidNumber(value: unknown, min: number, max: number): boolean {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
}

const isNonEmptyString = (v: unknown): boolean => typeof v === 'string' && v.length > 0

/**
 * A whitespace-only `name` becomes "Untitled", in place (v0.54.9, F4), before the name rule
 * runs. An empty name is still refused: Story Map never sends one (contract F07, F18), and
 * this app's forms trim every name, so a blank one only comes from a hand-edited file or an
 * older export. Rewritten rather than refused, so such a file still imports — a backup of
 * this app's own included. Separate from `validateImportData` to keep its complexity where it is.
 */
function untitleWhitespaceName(record: Record<string, unknown>): void {
  if (isWhitespaceOnly(record.name)) record.name = UNTITLED
}

/**
 * The most milestones a project may carry in THIS file. The first matching row
 * wins:
 *
 *   1. it declares `source: 'spert-story-map'` — whatever else it carries,
 *      `_exportType` included                        → STORY_MAP_MILESTONE_LIMIT
 *   2. it is this app's per-project export          → MILESTONE_CEILING
 *   3. both workspace reconciliation tokens are
 *      non-empty strings (this app's workspace export) → MILESTONE_CEILING
 *   4. anything else — Story Map files from before it declared `source`, and
 *      hand-made files                              → STORY_MAP_MILESTONE_LIMIT
 *
 * Row 1 keeps Story Map's contract (its send limit) whatever else a file says.
 * Row 4 keeps old Story Map files at the limit they were always held to.
 *
 * ⚠️ The tokens are '' when `window` is undefined (`getWorkspaceId`), so a
 * workspace export built outside a browser is judged by row 4. Every test that
 * round-trips one runs in jsdom.
 *
 * Lives here, not in `import-limits.ts`, so a test that mocks the constants
 * reaches it.
 */
export function milestoneLimitFor(d: Record<string, unknown>): number {
  if (declaresStoryMapSource(d)) return STORY_MAP_MILESTONE_LIMIT
  if (declaresProjectSubsetExport(d)) return MILESTONE_CEILING
  if (isNonEmptyString(d._originRef) && isNonEmptyString(d._storageRef)) return MILESTONE_CEILING
  return STORY_MAP_MILESTONE_LIMIT
}

// --- Field allowlists (M1, v0.28.3) ---
//
// Imported JSON only carries schema-defined fields into the store. Unknown
// keys at any nesting level are silently stripped during validation. Without
// this, a crafted Story Map or Forecaster export could smuggle arbitrary
// properties into Zustand state — and via `setDoc(..., {merge: true})` into
// Firestore (the `owner`/`members` keys are explicitly destructured by
// `saveProject`, but every OTHER unknown key would round-trip to the cloud).
//
// Pickers construct fresh objects from the validated input — they do not
// mutate the input, but `validateImportData` then reassigns the picked
// arrays back onto `data` so the caller observes the normalized shape.

// ⚠️ EACH ALLOWLIST IS DERIVED FROM A `Record<keyof T, true>`, NOT WRITTEN AS A
// LITERAL SET. `new Set<keyof T>([...])` constrains each ELEMENT's type but says
// nothing about COMPLETENESS: a key omitted from the list compiles clean, and
// `pick()` below then silently strips that field from EVERY import. The failure
// is invisible — no type error, and the only signal is a field quietly ceasing
// to survive an import.
//
// A `Record<keyof T, true>` is exhaustive by construction, so adding a field to
// `Project`, `Sprint`, `Milestone`, `ProductivityAdjustment` or `ChangeLogEntry`
// now fails `tsc` here until it is classified. Same idiom as
// `_PROJECT_WRITE_KEYS_GUARD` (`shared/firebase/firestore-driver.ts`), which
// closes the equivalent hole for the Firestore write mask.
//
// ⚠️ THIS IS A SECURITY CONTROL, NOT HOUSEKEEPING — see the paragraph above.
// Setting a key to `false` deliberately EXCLUDES it from imports; that is a real
// choice and must be commented where it is made. Today all five are all-true.
// See `docs/SPEC_DEVIATIONS.md` SD-3.
const keysOf = <T,>(m: Record<keyof T, true>): Set<keyof T> =>
  new Set(Object.keys(m) as (keyof T)[])

const ALLOWED_PROJECT_KEYS = keysOf<Project>({
  id: true, name: true, sprintCadenceWeeks: true, projectStartDate: true,
  projectFinishDate: true, firstSprintStartDate: true, unitOfMeasure: true,
  productivityAdjustments: true, milestones: true, createdAt: true,
  updatedAt: true,
})
const ALLOWED_SPRINT_KEYS = keysOf<Sprint>({
  id: true, projectId: true, sprintNumber: true, sprintStartDate: true,
  sprintFinishDate: true, customFinishDate: true, doneValue: true,
  backlogAtSprintEnd: true, includedInForecast: true, createdAt: true,
  updatedAt: true,
})
const ALLOWED_MILESTONE_KEYS = keysOf<Milestone>({
  id: true, name: true, backlogSize: true, color: true, showOnChart: true,
  createdAt: true, updatedAt: true,
})
const ALLOWED_PA_KEYS = keysOf<ProductivityAdjustment>({
  id: true, name: true, startDate: true, endDate: true, factor: true,
  enabled: true, reason: true, createdAt: true, updatedAt: true,
})
const ALLOWED_CHANGELOG_KEYS = keysOf<ChangeLogEntry>({
  t: true, op: true, entity: true, id: true, count: true, source: true,
})

function pick<K extends string>(src: Record<string, unknown>, allowed: Set<K>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const key of allowed) {
    if (key in src) out[key] = src[key]
  }
  return out
}

function pickProject(p: Record<string, unknown>): Project {
  const out = pick(p, ALLOWED_PROJECT_KEYS) as Record<string, unknown>
  if (Array.isArray(out.milestones)) {
    out.milestones = (out.milestones as Record<string, unknown>[]).map(pickMilestone)
  }
  if (Array.isArray(out.productivityAdjustments)) {
    out.productivityAdjustments = (out.productivityAdjustments as Record<string, unknown>[]).map(pickProductivityAdjustment)
  }
  return out as unknown as Project
}

function pickSprint(s: Record<string, unknown>): Sprint {
  return pick(s, ALLOWED_SPRINT_KEYS) as unknown as Sprint
}

function pickMilestone(m: Record<string, unknown>): Milestone {
  return pick(m, ALLOWED_MILESTONE_KEYS) as unknown as Milestone
}

function pickProductivityAdjustment(a: Record<string, unknown>): ProductivityAdjustment {
  return pick(a, ALLOWED_PA_KEYS) as unknown as ProductivityAdjustment
}

function pickChangeLogEntry(e: Record<string, unknown>): ChangeLogEntry {
  return pick(e, ALLOWED_CHANGELOG_KEYS) as unknown as ChangeLogEntry
}

/**
 * Validate that imported data has the expected shape before loading it into the store.
 * Throws a descriptive error if validation fails.
 *
 * As of v0.28.3, this also strips unknown keys at every nesting level
 * (project, sprint, milestone, productivityAdjustment, _changeLog entries).
 * Callers observe the normalized shape via in-place reassignment of the
 * `projects`, `sprints`, and `_changeLog` arrays on the validated `data`.
 *
 * ── ⚠️ DECLINED FOR FURTHER COVERAGE WORK, ON EVIDENCE ─────────────────────
 * This function is cc 96 — by far the highest in the codebase — and that is
 * exactly why a future session will arrive here intending to refactor or
 * "improve coverage". Both were considered and declined, and the reason is
 * measurement rather than preference.
 *
 * A mutation run over this file scored **89.29%, with 7 of 18 live mutants
 * inside this function**. That is a stronger answer to "would a break be
 * caught?" than any other target in the codebase has, and stronger than the
 * perturbation pass that examined its neighbours would have produced — which
 * is why this function was deliberately EXCLUDED from that pass rather than
 * overlooked.
 *
 * Its 79 tests are a rejection table: one test per malformed input, each named
 * for what it rejects. The cc is high because the validation surface is wide,
 * not because the logic is tangled — every branch is a separate guard against
 * a separate malformation.
 *
 * ⚠️ Do not re-derive this. Cite the mutation figure. If you are about to
 * decompose the function, re-run mutation FIRST and compare against 89.29% —
 * a decomposition that lowers it has moved logic out of the net's reach.
 */
export function validateImportData(data: unknown): data is ExportData {
  if (!data || typeof data !== 'object') {
    throw new Error('Import data must be a JSON object.')
  }

  const d = data as Record<string, unknown>

  if (!Array.isArray(d.projects)) {
    throw new Error('Import data is missing a valid "projects" array.')
  }
  if (!Array.isArray(d.sprints)) {
    throw new Error('Import data is missing a valid "sprints" array.')
  }

  // Track project IDs to detect duplicates
  const projectIds = new Set<string>()
  const limit = milestoneLimitFor(d)

  for (let i = 0; i < d.projects.length; i++) {
    const p = d.projects[i] as Record<string, unknown> | null
    if (!p || typeof p !== 'object') {
      throw new Error(`Project at index ${i} is not a valid object.`)
    }
    if (typeof p.id !== 'string' || !p.id) {
      throw new Error(`Project at index ${i} is missing a valid "id".`)
    }
    if (projectIds.has(p.id)) {
      throw new Error(`Duplicate project ID "${p.id}" found at index ${i}.`)
    }
    projectIds.add(p.id)

    untitleWhitespaceName(p)
    if (typeof p.name !== 'string' || !p.name) {
      throw new Error(`Project at index ${i} is missing a valid "name".`)
    }
    if (p.name.length > MAX_STRING_LENGTH) {
      throw new Error(`Project at index ${i} has a name exceeding ${MAX_STRING_LENGTH} characters.`)
    }
    if (typeof p.unitOfMeasure !== 'string') {
      throw new Error(`Project at index ${i} is missing a valid "unitOfMeasure".`)
    }
    if (p.unitOfMeasure.length > MAX_STRING_LENGTH) {
      throw new Error(`Project at index ${i} has a unitOfMeasure exceeding ${MAX_STRING_LENGTH} characters.`)
    }

    // Validate optional sprintCadenceWeeks
    if (p.sprintCadenceWeeks !== undefined && !isValidNumber(p.sprintCadenceWeeks, 1, 52)) {
      throw new Error(`Project at index ${i} has invalid sprintCadenceWeeks (must be 1-52).`)
    }

    // Validate optional firstSprintStartDate
    if (p.firstSprintStartDate !== undefined && !isValidIsoDate(p.firstSprintStartDate)) {
      throw new Error(`Project at index ${i} has invalid firstSprintStartDate (must be YYYY-MM-DD format).`)
    }

    // Validate optional milestones
    if (p.milestones !== undefined) {
      if (!Array.isArray(p.milestones)) {
        throw new Error(`Project at index ${i} has invalid "milestones" (must be an array).`)
      }
      if (p.milestones.length > limit) {
        throw new Error(`Project at index ${i} has more than ${limit} milestones.`)
      }
      const milestoneIds = new Set<string>()
      for (let j = 0; j < p.milestones.length; j++) {
        const m = p.milestones[j] as Record<string, unknown> | null
        if (!m || typeof m !== 'object') {
          throw new Error(`Project ${i}, milestone at index ${j} is not a valid object.`)
        }
        if (typeof m.id !== 'string' || !m.id) {
          throw new Error(`Project ${i}, milestone at index ${j} is missing a valid "id".`)
        }
        if (milestoneIds.has(m.id)) {
          throw new Error(`Project ${i}, duplicate milestone ID "${m.id}" at index ${j}.`)
        }
        milestoneIds.add(m.id)
        untitleWhitespaceName(m)
        if (typeof m.name !== 'string' || !m.name) {
          throw new Error(`Project ${i}, milestone at index ${j} is missing a valid "name".`)
        }
        if (m.name.length > MAX_STRING_LENGTH) {
          throw new Error(`Project ${i}, milestone at index ${j} has a name exceeding ${MAX_STRING_LENGTH} characters.`)
        }
        // Floor is 0, not 0.01: backlogSize === 0 is the "milestone completed"
        // sentinel (introduced with the v0.31.2 milestone model) — set by the
        // user, or, since Story Map v0.53.8, sent by Story Map for a release
        // whose work is all done. Negative values, NaN, and non-numbers are
        // still rejected by isValidNumber.
        if (!isValidNumber(m.backlogSize, 0, MAX_NUMERIC_VALUE)) {
          throw new Error(`Project ${i}, milestone at index ${j} has invalid backlogSize (must be >= 0 and <= ${MAX_NUMERIC_VALUE}).`)
        }
        if (typeof m.color !== 'string' || !m.color) {
          throw new Error(`Project ${i}, milestone at index ${j} is missing a valid "color".`)
        }
        if (m.showOnChart !== undefined && typeof m.showOnChart !== 'boolean') {
          throw new Error(`Project ${i}, milestone at index ${j} has invalid "showOnChart" (must be a boolean).`)
        }
      }
    }
  }

  // Track sprint IDs to detect duplicates
  const sprintIds = new Set<string>()

  for (let i = 0; i < d.sprints.length; i++) {
    const s = d.sprints[i] as Record<string, unknown> | null
    if (!s || typeof s !== 'object') {
      throw new Error(`Sprint at index ${i} is not a valid object.`)
    }
    if (typeof s.id !== 'string' || !s.id) {
      throw new Error(`Sprint at index ${i} is missing a valid "id".`)
    }
    if (sprintIds.has(s.id)) {
      throw new Error(`Duplicate sprint ID "${s.id}" found at index ${i}.`)
    }
    sprintIds.add(s.id)

    if (typeof s.projectId !== 'string' || !s.projectId) {
      throw new Error(`Sprint at index ${i} is missing a valid "projectId".`)
    }

    // Validate sprintNumber is a positive integer within range
    if (!isValidNumber(s.sprintNumber, MIN_SPRINT_NUMBER, MAX_SPRINT_NUMBER)) {
      throw new Error(`Sprint at index ${i} has invalid sprintNumber (must be ${MIN_SPRINT_NUMBER}-${MAX_SPRINT_NUMBER}).`)
    }
    if (!Number.isInteger(s.sprintNumber)) {
      throw new Error(`Sprint at index ${i} has non-integer sprintNumber.`)
    }

    // Validate doneValue is non-negative and within range
    if (!isValidNumber(s.doneValue, 0, MAX_NUMERIC_VALUE)) {
      throw new Error(`Sprint at index ${i} has invalid doneValue (must be 0-${MAX_NUMERIC_VALUE}).`)
    }

    // Validate optional backlogAtSprintEnd
    if (s.backlogAtSprintEnd !== undefined && !isValidNumber(s.backlogAtSprintEnd, 0, MAX_NUMERIC_VALUE)) {
      throw new Error(`Sprint at index ${i} has invalid backlogAtSprintEnd (must be 0-${MAX_NUMERIC_VALUE}).`)
    }

    // Validate sprint dates
    if (s.sprintStartDate !== undefined && !isValidIsoDate(s.sprintStartDate)) {
      throw new Error(`Sprint at index ${i} has invalid sprintStartDate (must be YYYY-MM-DD format).`)
    }
    if (s.sprintFinishDate !== undefined && !isValidIsoDate(s.sprintFinishDate)) {
      throw new Error(`Sprint at index ${i} has invalid sprintFinishDate (must be YYYY-MM-DD format).`)
    }
    if (s.customFinishDate !== undefined && !isValidIsoDate(s.customFinishDate)) {
      throw new Error(`Sprint at index ${i} has invalid customFinishDate (must be YYYY-MM-DD format).`)
    }
  }

  // Normalize: strip unknown keys at every nesting level. Reassigns the
  // arrays in place so all callers observe the cleaned shape.
  d.projects = (d.projects as Record<string, unknown>[]).map(pickProject)
  d.sprints = (d.sprints as Record<string, unknown>[]).map(pickSprint)
  if (Array.isArray(d._changeLog)) {
    d._changeLog = (d._changeLog as Record<string, unknown>[]).map(pickChangeLogEntry)
  }

  return true
}
