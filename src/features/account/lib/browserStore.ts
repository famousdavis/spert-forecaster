// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import type { Project, Sprint } from '@/shared/types'
import type { ChangeLogEntry } from '@/shared/state/storage'
import { PROJECT_COLORS, isUnsafePrefKey, type ProjectColor, type ProjectPref } from '@/shared/lib/project-prefs'
import { awaitsLegacyDecision, lsGet, lsSet } from './keys'
import { PROJECT_STORE_KEY, SETTINGS_STORE_KEY } from './persistTarget'

/**
 * This browser's own records, read and written directly (ACCT26 Step 1b §2.8, C-07): `spert-data`'s persist envelope
 * (`{state: {projects, sprints, _originRef, _changeLog, cloudAccountId}, version}`) and `spert-settings`' browser
 * record. Pure and synchronous. Used only while signed in (the stores' target is `'account'`, so the project store
 * never writes `spert-data` then) by the per-account phase, the recogniser, the move, Close and D21's resume, and by
 * P5's clean-up; every caller holds the account lock. Each write is read-modify-write with no `await` between the read
 * and the write, so nothing interleaves within one tab, and the lock keeps the other tabs out.
 *
 * `spert-data` is NOT this browser's own while it awaits its decision (`legacyDecide`), or while it holds an account's
 * view (`cloudAccountId` set: an old tab's write the router has not yet moved aside): then it has no items here (I1).
 */

export interface BrowserData {
  /** The readable projects (an object with a string id and name), in store order. */
  projects: Project[]
  sprints: Sprint[]
  originRef: string
  changeLog: ChangeLogEntry[]
  /** Projects that could not be read: never listed or counted (P6). */
  unreadable: number
}

type Envelope = { state?: Record<string, unknown>; version?: unknown }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

export function isReadableProject(v: unknown): v is Project {
  return isObj(v) && typeof v.id === 'string' && v.id !== '' && typeof v.name === 'string'
}

function readEnvelope(key: string): Envelope | null | 'unreadable' {
  const raw = lsGet(key)
  if (raw === null) return null
  try {
    const v = JSON.parse(raw) as unknown
    return isObj(v) ? (v as Envelope) : 'unreadable'
  } catch {
    return 'unreadable'
  }
}

/** The state of `spert-data` when it is this browser's own (absent counts as an empty store), else null. */
function ownState(): Record<string, unknown> | null {
  if (awaitsLegacyDecision()) return null
  const env = readEnvelope(PROJECT_STORE_KEY)
  if (env === null) return {}
  if (env === 'unreadable') return null
  const st = isObj(env.state) ? env.state : {}
  if (typeof st.cloudAccountId === 'string' && st.cloudAccountId !== '') return null
  return st
}

/** Parses a store's state (also a legacy record's `raw`): readable projects, their sprints, and the dataset fields. */
export function parseStoreState(st: Record<string, unknown>): BrowserData {
  const all = Array.isArray(st.projects) ? st.projects : []
  const projects = all.filter(isReadableProject)
  const sprints = (Array.isArray(st.sprints) ? st.sprints : []).filter(
    (s): s is Sprint => isObj(s) && typeof s.id === 'string' && typeof s.projectId === 'string',
  )
  return {
    projects,
    sprints,
    originRef: typeof st._originRef === 'string' ? st._originRef : '',
    changeLog: Array.isArray(st._changeLog) ? (st._changeLog as ChangeLogEntry[]) : [],
    unreadable: all.length - projects.length,
  }
}

/** This browser's own projects, or null while `spert-data` is not this browser's own (I1). */
export function readBrowserData(): BrowserData | null {
  const st = ownState()
  return st === null ? null : parseStoreState(st)
}

/** One browser project with its sprints, or null. */
export function readBrowserProject(id: string): { data: BrowserData; project: Project; sprints: Sprint[] } | null {
  const data = readBrowserData()
  const project = data?.projects.find((p) => p.id === id)
  if (!data || !project) return null
  return { data, project, sprints: data.sprints.filter((s) => s.projectId === id) }
}

/** The browser settings record's state, or null when absent or unreadable. */
export function readBrowserSettings(): Record<string, unknown> | null {
  const env = readEnvelope(SETTINGS_STORE_KEY)
  return env !== null && env !== 'unreadable' && isObj(env.state) ? env.state : null
}

/** A tile colour and archive in a settings state (a browser record's, or a legacy record's `settingsRaw`). */
export function prefOf(settingsState: Record<string, unknown> | null, id: string): ProjectPref | undefined {
  const prefs = settingsState?.projectPrefs
  if (!isObj(prefs) || isUnsafePrefKey(id) || !Object.prototype.hasOwnProperty.call(prefs, id)) return undefined
  const p = prefs[id]
  if (!isObj(p)) return undefined
  const out: ProjectPref = {}
  if (PROJECT_COLORS.includes(p.color as ProjectColor)) out.color = p.color as ProjectColor
  if (p.archived === true) out.archived = true
  return out.color === undefined && out.archived === undefined ? undefined : out
}

/**
 * Removes project `id` and its sprints from `spert-data`, and its tile colour and archive from the browser settings
 * record (§7.4: the move took it into the account). Read-modify-write, no await. False when `spert-data` is not this
 * browser's own, or storage refused.
 */
export function removeBrowserProject(id: string): boolean {
  const env = readEnvelope(PROJECT_STORE_KEY)
  const st = ownState()
  if (st === null || env === null || env === 'unreadable') return false
  const projects = Array.isArray(st.projects) ? st.projects : []
  const sprints = Array.isArray(st.sprints) ? st.sprints : []
  const next = {
    ...env,
    state: {
      ...st,
      projects: projects.filter((p) => !(isObj(p) && p.id === id)),
      sprints: sprints.filter((s) => !(isObj(s) && s.projectId === id)),
    },
  }
  if (!lsSet(PROJECT_STORE_KEY, JSON.stringify(next))) return false
  const settings = readEnvelope(SETTINGS_STORE_KEY)
  if (settings !== null && settings !== 'unreadable' && isObj(settings.state) && isObj(settings.state.projectPrefs)
    && Object.prototype.hasOwnProperty.call(settings.state.projectPrefs, id)) {
    const prefs = { ...settings.state.projectPrefs }
    delete prefs[id]
    lsSet(SETTINGS_STORE_KEY, JSON.stringify({ ...settings, state: { ...settings.state, projectPrefs: prefs } }))
  }
  return true
}
