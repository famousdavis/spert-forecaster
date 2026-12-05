// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// The ids a local-to-cloud upload gave out (v0.54.9, F1), kept in this browser until an upload
// succeeds in full.
//
// When another account already holds a project's id, the upload saves the project under a new id.
// If the upload then fails partway (a tile-colour write, a dropped connection), the mode stays
// local and the user clicks again: the second click must reach the copy the first one made, not
// make another. The cloud cannot say where that copy is (a read of an id this account does not
// hold is refused, whether or not it exists), so the upload remembers it here, by account and by
// local id. Kept in localStorage, not memory, so a reload between the two clicks changes nothing.
// Students who import the same class file share project ids, so this is the ordinary classroom
// case, not a rarity.

/** `{ [uid]: { [localId]: cloudId } }`. */
export const MIGRATION_ID_MAP_KEY = 'spert-migration-ids'

type IdMap = Record<string, string>

function readAll(): Record<string, IdMap> {
  if (typeof localStorage === 'undefined') return {}
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(MIGRATION_ID_MAP_KEY) ?? '{}')
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, IdMap>) : {}
  } catch {
    return {}
  }
}

function writeAll(all: Record<string, IdMap>): void {
  if (typeof localStorage === 'undefined') return
  if (Object.keys(all).length === 0) localStorage.removeItem(MIGRATION_ID_MAP_KEY)
  else localStorage.setItem(MIGRATION_ID_MAP_KEY, JSON.stringify(all))
}

/** The cloud id an earlier upload by `uid` gave this local project, or undefined. Anything that is not text is ignored. */
export function recordedCloudId(uid: string, localId: string): string | undefined {
  const forUser = readAll()[uid]
  const id = typeof forUser === 'object' && forUser !== null ? forUser[localId] : undefined
  return typeof id === 'string' && id !== '' ? id : undefined
}

/** Remember that this upload saved `localId` under `cloudId`. */
export function recordCloudId(uid: string, localId: string, cloudId: string): void {
  const all = readAll()
  const forUser = typeof all[uid] === 'object' && all[uid] !== null ? all[uid] : {}
  writeAll({ ...all, [uid]: { ...forUser, [localId]: cloudId } })
}

/** Forget `uid`'s ids: its upload succeeded in full. */
export function clearRecordedCloudIds(uid: string): void {
  const all = readAll()
  if (!(uid in all)) return
  const { [uid]: _gone, ...rest } = all
  writeAll(rest)
}
