// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { freshLegacyKey, legacyPrefix, legacySeq, lsGet, lsKeys, lsSet } from './keys'
import { PROJECT_STORE_KEY, type LegacyRecord } from './persistTarget'

/**
 * When storage refuses the copy of an account's `spert-data` (FX14, design D, Orch-ACCT-3; C-12 case 2). The copy
 * (`moveAsideForAccount`) needs free space for the whole store a second time; near the browser's quota it is refused on
 * every load, and a store held for its account would then keep the page waiting signed out with no end. This MOVES the
 * store into its account's legacy records instead, one project at a time, so a step needs room for about one project
 * (Room, below), not for the whole store:
 *
 * 1. Write the largest project left, with its sprints, into this move's record (a new record the first time, appended
 *    to it after), with the store's other fields (`_originRef`, `_changeLog`, …) and the settings the caller passes;
 *    read it back.
 * 2. Rewrite `spert-data` without that project. The store keeps its label throughout, so it stays held and unshown.
 * 3. Repeat until the store holds no project and no sprint. The caller then writes the empty browser store, as after a
 *    copy (the normal path); the decision first keeps only the per-device settings (`decide.ts`, FX22).
 *
 * Crash safety: a stop between 1 and 2 leaves the project in both places. The store is still labelled, so the next read
 * (the router) or the next report (the decision) moves it again; a project whose latest copy in this account's records
 * is equal is then only removed from the store. Nothing is ever in neither place. An open v0.55.1 tab that writes its
 * whole store back mid-move is moved in turn: an unchanged project is only removed, a changed one becomes the latest copy
 * of its id (one row per id, L2-05: `legacy.ts` `latestRows`).
 *
 * A move that stopped part-way continues in its own record (the latest of this uid, of the same kind); any other move
 * starts a record under the key `{at}:{i}` (`freshLegacyKey`): the index makes two moves in one millisecond distinct,
 * and it never replaces a record.
 *
 * Room: the first write needs room for the store's other fields and the settings as well as its project, and a record
 * holds the store as a JSON string, so each moved project grows storage by its escaping (one character per `"` and
 * `\`) once it has left the store. Too little room for a step stops the move where it is, logged, and the store stays
 * held as before (v0.55.1's own full state).
 */

type Obj = Record<string, unknown>

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const idOf = (p: unknown): string | null => (isObj(p) && typeof p.id === 'string' && p.id !== '' ? p.id : null)
const ownedBy = (s: unknown, id: string): boolean => isObj(s) && s.projectId === id
const sprintsOf = (sprints: unknown[], id: string | null): unknown[] => (id === null ? [] : sprints.filter((s) => ownedBy(s, id)))
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

/** Far more steps than any store has projects: a bound, so an old tab rewriting the store forever cannot hold the page. */
const MAX_STEPS = 10_000

function parseObj(raw: string | null): Obj | null {
  if (raw === null) return null
  try {
    const v = JSON.parse(raw) as unknown
    return isObj(v) ? v : null
  } catch {
    return null
  }
}

interface Store { env: Obj; state: Obj; projects: unknown[]; sprints: unknown[] }

/** `spert-data` while it is labelled for `uid`; null once it is not (an open old tab relabelled or replaced it). */
function storeFor(uid: string): Store | null {
  const env = parseObj(lsGet(PROJECT_STORE_KEY))
  const state = env && isObj(env.state) ? env.state : null
  if (!env || !state || state.cloudAccountId !== uid) return null
  return { env, state, projects: list(state.projects), sprints: list(state.sprints) }
}

/**
 * FX14 (a): labels an unlabelled `spert-data` for `uid` (only `cloudAccountId` changes), so a reload whose first report
 * is null still holds it for `uid` (contract §3.3: a labelled store is its account's, whatever auth reports). False when
 * storage refused the write, or the store is not an unlabelled envelope.
 */
export function labelStoreFor(uid: string): boolean {
  const env = parseObj(lsGet(PROJECT_STORE_KEY))
  if (!env || !isObj(env.state) || (env.state.cloudAccountId !== undefined && env.state.cloudAccountId !== '')) return false
  const ok = lsSet(PROJECT_STORE_KEY, JSON.stringify({ ...env, state: { ...env.state, cloudAccountId: uid } })) && storeFor(uid) !== null
  if (!ok) console.error('[spert-account] storage refused labelling this browser\'s store for its account; it stays held, unshown')
  return ok
}

interface Held { key: string; at: number; seq: number; value: string; rec: Obj; state: Obj }

/** This uid's readable records, oldest first, as `legacy.ts` orders them (`at`, then the key's index). */
function recordsOf(uid: string): Held[] {
  const out: Held[] = []
  for (const key of lsKeys(legacyPrefix(uid))) {
    const value = lsGet(key)
    const rec = parseObj(value)
    const env = rec && typeof rec.raw === 'string' && typeof rec.at === 'number' ? parseObj(rec.raw) : null
    if (value !== null && rec && env && isObj(env.state)) out.push({ key, at: rec.at as number, seq: legacySeq(uid, key), value, rec, state: env.state })
  }
  return out.sort((a, b) => a.at - b.at || a.seq - b.seq)
}

/**
 * A record already holds this project as the store has it, with the same settings (its tile colour and archive): the
 * latest copy of its id is equal (an element with no id: an equal one). Anything else is written again: more copies,
 * never fewer.
 */
function heldAlready(uid: string, project: unknown, id: string | null, sprints: unknown[], settingsRaw: string | undefined): boolean {
  const records = recordsOf(uid)
  if (id === null) return records.some((r) => r.rec.settingsRaw === settingsRaw && list(r.state.projects).some((p) => same(p, project)))
  for (const r of records.reverse()) {
    const copy = list(r.state.projects).find((p) => idOf(p) === id)
    if (copy !== undefined) return r.rec.settingsRaw === settingsRaw && same(copy, project) && same(sprintsOf(list(r.state.sprints), id), sprints)
  }
  return false
}

/**
 * The store's largest project (with its sprints): moved first, while the record is smallest, so the step that needs the
 * most room comes before the record has grown by what earlier steps moved.
 */
function largest(s: Store): number {
  let at = 0
  let max = -1
  s.projects.forEach((p, i) => {
    const size = JSON.stringify(p).length + JSON.stringify(sprintsOf(s.sprints, idOf(p))).length
    if (size > max) {
      max = size
      at = i
    }
  })
  return at
}

/** The store's fields other than its projects and sprints (`_originRef`, `_changeLog`, the label, …). */
const datasetOf = (state: Obj): Obj => ({ ...state, projects: null, sprints: null })

function stop(why: string): false {
  console.error(`[spert-account] ${why}; this browser's account store stays held, unshown, and is moved again at the next read`)
  return false
}

const REFUSED = 'storage refused a step of moving this account\'s store'
const NOT_ITS = 'the store is no longer this account\'s'

/** One move: its record (key, `at`), what it holds so far, and the value last written (or found) there. */
interface Move {
  uid: string
  origin: LegacyRecord['origin']
  live: boolean
  settingsRaw: string | undefined
  key: string
  at: number
  projects: unknown[]
  sprints: unknown[]
  written: string | null
}

/**
 * A move that stopped part-way continues in its record when that is this uid's latest and of this move's kind (the
 * same origin, settings, `live` and other fields): appending needs room for one project, a new record for the other
 * fields and the settings too. Anything else starts a new record under a fresh key.
 */
function startMove(uid: string, origin: LegacyRecord['origin'], now: number, live: boolean, settingsRaw: string | undefined): Move {
  const start = storeFor(uid)
  const last = recordsOf(uid).at(-1)
  const kind = (r: Held) => !r.rec.prefsOnly && r.rec.origin === origin && r.rec.live === live && r.rec.settingsRaw === settingsRaw
  const resume = start && last && kind(last) && same(datasetOf(last.state), datasetOf(start.state)) ? last : null
  if (!resume) return { uid, origin, live, settingsRaw, key: freshLegacyKey(uid, now), at: now, projects: [], sprints: [], written: null }
  return {
    uid, origin, live, settingsRaw, key: resume.key, at: resume.at,
    projects: list(resume.state.projects), sprints: list(resume.state.sprints), written: resume.value,
  }
}

/**
 * Writes the move's record: the store's other fields as they are now, what has moved so far, the settings; read back.
 * FX21: never over a different record. The key must be free, or hold what this move last wrote (or found) there; if
 * anything else is there (another move in the same millisecond, another tab's write), the record goes to the next free
 * key, holding everything this move has moved so far: more copies, never fewer.
 */
function save(m: Move, s: Store): boolean {
  const rec: LegacyRecord = {
    origin: m.origin, at: m.at, raw: JSON.stringify({ ...s.env, state: { ...s.state, projects: m.projects, sprints: m.sprints } }),
    ...(m.settingsRaw === undefined ? {} : { settingsRaw: m.settingsRaw }), live: m.live,
  }
  const value = JSON.stringify(rec)
  if (value === m.written) return true
  const there = lsGet(m.key)
  if (there !== null && there !== m.written) m.key = freshLegacyKey(m.uid, m.at)
  if (!lsSet(m.key, value) || lsGet(m.key) !== value) return false
  m.written = value
  return true
}

/** Puts `project` and its sprints into the move's record (in place of an earlier copy there), then saves it. */
function putInRecord(m: Move, s: Store, project: unknown, id: string | null, its: unknown[]): boolean {
  const prev = { projects: m.projects, sprints: m.sprints }
  const pos = id === null ? -1 : m.projects.findIndex((x) => idOf(x) === id)
  m.projects = pos < 0 ? [...m.projects, project] : m.projects.map((x, i) => (i === pos ? project : x))
  m.sprints = [...(id === null ? m.sprints : m.sprints.filter((x) => !ownedBy(x, id))), ...its]
  if (save(m, s)) return true
  m.projects = prev.projects
  m.sprints = prev.sprints
  return false
}

/** Rewrites `spert-data` without `project` and its sprints, read fresh (an old tab's other changes stay). */
function dropFromStore(uid: string, project: unknown, id: string | null): boolean {
  const fresh = storeFor(uid)
  if (!fresh) return stop(NOT_ITS)
  const json = JSON.stringify(project)
  const drop = id === null ? fresh.projects.findIndex((x) => JSON.stringify(x) === json) : -1
  const projects = id === null ? fresh.projects.filter((_, i) => i !== drop) : fresh.projects.filter((x) => idOf(x) !== id)
  const sprints = id === null ? fresh.sprints : fresh.sprints.filter((x) => !ownedBy(x, id))
  return lsSet(PROJECT_STORE_KEY, JSON.stringify({ ...fresh.env, state: { ...fresh.state, projects, sprints } })) || stop(REFUSED)
}

/** One step: the largest project into the record (unless its latest copy there is equal), then out of the store. */
function moveProject(m: Move, s: Store): boolean {
  const project = s.projects[largest(s)]
  const id = idOf(project)
  const its = sprintsOf(s.sprints, id)
  if (!heldAlready(m.uid, project, id, its, m.settingsRaw) && !putInRecord(m, s, project, id, its)) return stop(REFUSED)
  // Only now, with the project in a record and read back, does the store lose it.
  return dropFromStore(m.uid, project, id)
}

/** Sprints left with no project (the copy keeps them too): moved together, then out of the store. */
function moveOrphans(m: Move, s: Store): boolean {
  const prev = m.sprints
  m.sprints = [...m.sprints, ...s.sprints.filter((x) => !prev.some((y) => same(x, y)))]
  if (!save(m, s)) {
    m.sprints = prev
    return stop(REFUSED)
  }
  const fresh = storeFor(m.uid)
  if (!fresh) return stop(NOT_ITS)
  return lsSet(PROJECT_STORE_KEY, JSON.stringify({ ...fresh.env, state: { ...fresh.state, sprints: [] } })) || stop(REFUSED)
}

/**
 * The store holds no project and no sprint. Its other fields and the settings are in the move's record, brought up to
 * date; when nothing moved in this move (all of it was already held), in a record of their own unless one holds them.
 */
function finishMove(m: Move, s: Store): boolean {
  if (m.written === null && recordsOf(m.uid).some((r) => r.rec.settingsRaw === m.settingsRaw && same(datasetOf(r.state), datasetOf(s.state)))) return true
  return save(m, s) || stop(REFUSED)
}

/**
 * Moves `spert-data`, labelled `uid`, into `uid`'s legacy records one project at a time. True when the store holds no
 * project and no sprint and every one of them is in a record (the caller then writes the empty browser store); false
 * when storage refused a step or the store stopped being `uid`'s: what has moved stays moved, the rest stays held.
 */
export function moveInChunks(uid: string, origin: LegacyRecord['origin'], now: number, live: boolean, settingsRaw?: string): boolean {
  const m = startMove(uid, origin, now, live, settingsRaw)
  for (let step = 0; step < MAX_STEPS; step++) {
    const s = storeFor(uid)
    if (!s) return stop(NOT_ITS)
    const moved = s.projects.length > 0 ? moveProject(m, s) : s.sprints.length > 0 ? moveOrphans(m, s) : null
    if (moved === null) return finishMove(m, s)
    if (!moved) return false
  }
  return stop('the store kept changing while it was moved')
}
