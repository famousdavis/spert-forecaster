// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// localStorage abstraction for Zustand persistence

import { CHANGELOG_MAX_ENTRIES } from '@/shared/constants'
import { signedInUid } from '@/features/account/lib/session-store'

const STORAGE_KEY = 'spert-data'
export const WORKSPACE_ID_KEY = 'spert-workspace-id'

export interface StorageData {
  projects: unknown[]
  sprints: unknown[]
  version: string
}

export const storage = {
  getItem: (name: string): string | null => {
    if (typeof window === 'undefined') return null
    return localStorage.getItem(name)
  },
  setItem: (name: string, value: string): void => {
    if (typeof window === 'undefined') return
    localStorage.setItem(name, value)
  },
  removeItem: (name: string): void => {
    if (typeof window === 'undefined') return
    localStorage.removeItem(name)
  },
}

// Workspace identity — generated once per browser, persists across sessions
export function getWorkspaceId(): string {
  if (typeof window === 'undefined') return ''
  let id = localStorage.getItem(WORKSPACE_ID_KEY)
  if (!id) {
    id = crypto.randomUUID()
    localStorage.setItem(WORKSPACE_ID_KEY, id)
  }
  return id
}

// Structural operation log entry for export pipeline diagnostics
export interface ChangeLogEntry {
  t: number       // Unix timestamp in seconds
  op: string      // 'add' | 'delete' | 'import' | 'merge-import'
  entity: string  // 'project' | 'sprint' | 'adjustment' | 'milestone' | 'dataset'
  id?: string
  count?: number
  source?: string
}

// Append an entry to a changelog, capping at max size
export function appendChangeLogEntry(
  log: ChangeLogEntry[],
  entry: Omit<ChangeLogEntry, 't'>
): ChangeLogEntry[] {
  const updated = [...log, { ...entry, t: Math.floor(Date.now() / 1000) }]
  return updated.length > CHANGELOG_MAX_ENTRIES
    ? updated.slice(updated.length - CHANGELOG_MAX_ENTRIES)
    : updated
}

/**
 * The export's `_storageRef` (ACCT26): the settled signed-in uid while signed in, else this browser's workspace id.
 * There is no storage mode; the v0.21.0–v0.55.1 mode key is read only by the boot phase and the decision.
 */
export function currentStorageRef(): string {
  return signedInUid() || getWorkspaceId()
}

export { STORAGE_KEY }
