// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import type { Project, Sprint } from '@/shared/types'
import type { ChangeLogEntry } from '@/shared/state/storage'
import type { ProjectPref } from '@/shared/lib/project-prefs'
import { prefOf, readBrowserData, readBrowserProject, readBrowserSettings, removeBrowserProject } from './browserStore'
import { projectFingerprint } from './fingerprint'
import { readLegacyItem, removeLegacyRow, type LegacyItem } from './legacy'
import { getUnsent, listUnsent, removeUnsent, type HeldUnsent, type UploadSource } from './records'

/**
 * One upload candidate's item, whatever its source (ACCOUNT-CONTRACT §7.1): a project in this browser's store
 * (`local`), held unsent changes (`unsent`, D12), or a kept legacy row (`legacy`, D24 W-Q1). The move reads it, and
 * the result screen's Close, the per-account phase and a resumed move (D21) remove it, through here. Held items
 * (`unsent`, `legacy`) are never shown signed out (I3).
 */
export interface Item {
  src: UploadSource
  id: string
  name: string
  project: Project
  sprints: Sprint[]
  fp: string
  /** The dataset the item came from: the move's `_originRef` and `_changeLog` (W-Q3). */
  originRef: string
  changeLog: ChangeLogEntry[]
  /** Its tile colour and archive, which travel with it. */
  pref?: ProjectPref
  /** `unsent`: when it was held, whether it was a project shared with the person, and the account item it changes. */
  heldAt?: number
  shared?: boolean
  sourceId?: string
  /** `legacy`: W-3 (`differs`) or "Saved here while you were signed in" (`absent`). */
  label?: LegacyItem['label']
}

function fromUnsent(heldId: string, rec: HeldUnsent, browserOrigin: string): Item {
  const sprints = rec.sprints.filter((s) => s.projectId === rec.project.id)
  return {
    src: 'unsent', id: heldId, name: rec.name, project: rec.project, sprints,
    fp: projectFingerprint(rec.project, sprints), originRef: browserOrigin, changeLog: [],
    heldAt: rec.heldAt, shared: rec.shared, sourceId: rec.sourceId,
    // Contract §3.4: the held project's colour and archive travel with it, under the account's cap (P7).
    ...(rec.pref ? { pref: rec.pref } : {}),
  }
}

function fromLegacy(l: LegacyItem): Item {
  const { label, ...rest } = l
  return { ...rest, src: 'legacy', label }
}

/** This browser's own projects as items, and how many could not be read. Null data: not the browser's own (I1). */
export function localItems(): { items: Item[]; unreadable: number; originRef: string } {
  const data = readBrowserData()
  if (!data) return { items: [], unreadable: 0, originRef: '' }
  const settings = readBrowserSettings()
  const items = data.projects.map((project): Item => {
    const sprints = data.sprints.filter((s) => s.projectId === project.id)
    return {
      src: 'local', id: project.id, name: project.name, project, sprints, fp: projectFingerprint(project, sprints),
      originRef: data.originRef, changeLog: data.changeLog, pref: prefOf(settings, project.id),
    }
  })
  return { items, unreadable: data.unreadable, originRef: data.originRef }
}

export function unsentItems(uid: string): { items: Item[]; unreadable: number } {
  const origin = readBrowserData()?.originRef ?? ''
  const { items, unreadable } = listUnsent(uid)
  return { items: items.map(({ heldId, rec }) => fromUnsent(heldId, rec, origin)), unreadable }
}

export function legacyItemsFrom(kept: readonly LegacyItem[]): Item[] {
  return kept.map(fromLegacy)
}

/** The item as it is now, or null when it is gone or unreadable. */
export function readItem(uid: string, src: UploadSource, id: string): Item | null {
  if (src === 'local') {
    const found = readBrowserProject(id)
    if (!found) return null
    const { data, project, sprints } = found
    return {
      src, id, name: project.name, project, sprints, fp: projectFingerprint(project, sprints),
      originRef: data.originRef, changeLog: data.changeLog, pref: prefOf(readBrowserSettings(), id),
    }
  }
  if (src === 'unsent') {
    const rec = getUnsent(uid, id)
    return rec ? fromUnsent(id, rec, readBrowserData()?.originRef ?? '') : null
  }
  const l = readLegacyItem(uid, id)
  return l ? fromLegacy(l) : null
}

/** Takes the item out of this browser (a move's Close, or D21's resume, on a fingerprint match only: the caller's). */
export function removeItem(uid: string, src: UploadSource, id: string): void {
  if (src === 'local') removeBrowserProject(id)
  else if (src === 'unsent') removeUnsent(uid, id)
  else removeLegacyRow(uid, id)
}
