// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import type { Project, Sprint } from '@/shared/types'
import { projectToFirestoreDoc } from '@/shared/firebase/firestore-converters'

/**
 * Content equality and the record fingerprint (ACCT26 BUILD-SPEC §6; Step 1 §3.5).
 *
 * - **Content:** the canonical JSON (keys sorted at every depth, `undefined` dropped) of the fields the converter
 *   writes, minus `owner`, `members`, `updatedAt`, `createdAt`, `_originRef`, `_changeLog` and `schemaVersion`; the
 *   sprints sorted by id, each without `projectId`, `createdAt` and `updatedAt`. A browser project goes through
 *   `projectToFirestoreDoc` first, so both sides have the same shape (`productivityAdjustments` and `milestones` default
 *   to `[]` on both).
 * - **Fingerprint** (edit detection, K1/R1): the same content plus the project's `updatedAt` and every sprint's,
 *   hashed short so records stay small.
 */

const CONTENT_FIELDS = [
  'name', 'unitOfMeasure', 'sprintCadenceWeeks', 'projectStartDate', 'projectFinishDate', 'firstSprintStartDate',
] as const

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** JSON with keys sorted at every depth; `undefined` members dropped, as JSON.stringify drops them. */
export function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map((x) => (x === undefined ? 'null' : canonicalJson(x))).join(',')}]`
  if (isObj(v)) {
    const keys = Object.keys(v).filter((k) => v[k] !== undefined).sort()
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(v[k])}`).join(',')}}`
  }
  return JSON.stringify(v) ?? 'null'
}

const sprintsOf = (doc: Record<string, unknown>): Record<string, unknown>[] =>
  (Array.isArray(doc.sprints) ? doc.sprints : []).filter(isObj)

const byId = (a: Record<string, unknown>, b: Record<string, unknown>) => String(a.id).localeCompare(String(b.id))

function contentObject(doc: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const k of CONTENT_FIELDS) out[k] = doc[k]
  out.productivityAdjustments = Array.isArray(doc.productivityAdjustments) ? doc.productivityAdjustments : []
  out.milestones = Array.isArray(doc.milestones) ? doc.milestones : []
  out.sprints = sprintsOf(doc)
    .map(({ projectId: _p, createdAt: _c, updatedAt: _u, ...rest }) => rest)
    .sort(byId)
  return out
}

/** An account row's content (a raw Firestore project document). */
export function docContent(doc: unknown): string {
  return canonicalJson(contentObject(isObj(doc) ? doc : {}))
}

/** The document shape of a browser project (owner and the rest are irrelevant: content leaves them out). */
function asDoc(project: Project, sprints: readonly Sprint[]): Record<string, unknown> {
  return projectToFirestoreDoc(project, sprints.filter((s) => s.projectId === project.id), '') as unknown as Record<string, unknown>
}

/** A browser (or held, or legacy) project's content, comparable with `docContent` of an account row. */
export function projectContent(project: Project, sprints: readonly Sprint[]): string {
  return docContent(asDoc(project, sprints))
}

/** cyrb53: a fast 53-bit string hash. Edit detection only, never security. */
function hash53(str: string): string {
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 2654435761)
    h2 = Math.imul(h2 ^ ch, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)
}

/** The record fingerprint: content plus every `updatedAt` (the project's and each sprint's). */
export function projectFingerprint(project: Project, sprints: readonly Sprint[]): string {
  const doc = asDoc(project, sprints)
  const times = sprintsOf(doc).sort(byId).map((s) => [s.id, s.updatedAt ?? null])
  return `f${hash53(canonicalJson({ c: contentObject(doc), u: project.updatedAt ?? null, s: times }))}`
}
