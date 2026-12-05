// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// One-way local-to-cloud migration.
// Uploads all localStorage projects to Firestore, each under its own id where it can be.

import { useProjectStore } from '@/shared/state/project-store'
import { useSettingsStore } from '@/shared/state/settings-store'
import { getWorkspaceId, appendChangeLogEntry } from '@/shared/state/storage'
import { projectToFirestoreDoc, settingsToFirestoreDoc } from './firestore-converters'
import {
  saveProjectImmediate,
  saveProjectUpdateImmediate,
  saveSettingsImmediate,
  readProjectFromServer,
  uploadProjectPrefs,
} from './firestore-driver'
import { isPermissionDenied } from './firestore-errors'
import { clearRecordedCloudIds, recordCloudId, recordedCloudId } from './migration-id-map'
import { projectPrefOf } from '@/shared/lib/project-prefs'
import { upsertProfile } from './profileWrites'
import type { FirestoreProfileDoc, FirestoreProjectDoc } from './types'

export interface MigrationResult {
  projectsUploaded: number
  projectsSkipped: number
  settingsUploaded: boolean
  errors: string[]
  /**
   * The names of the projects saved under a new id, because another account already holds theirs
   * (v0.54.9). A notice, not an error: the upload still succeeded, and the switch completes.
   */
  reassigned: string[]
}

/**
 * Where a project goes in the cloud, and the write that puts it there (v0.54.9, F1: "create
 * first, own in place"). Returns the id it was saved under.
 *
 * ⚠️ There is no existence check. The rules refuse a read of a document that does not exist,
 * exactly as they refuse a read of another account's, so "does this id exist?" has no answer
 * for an id this account does not hold. From v0.42.1 the old check took that refusal as a
 * collision: every first upload gave every project a new id and reported an error, the mode
 * stayed local, and each retry added another copy of every project.
 *
 *   target = the id an earlier, partial upload recorded for this project, else its own id
 *   read the target from the server:
 *     this account owns it           → the masked update in place (no owner, no members key)
 *     readable, another owner's      → a new id: create, record
 *     refused                        → create at the target; if that is refused too, a new id:
 *                                      create, record
 *     anything else (offline…)       → throw: nothing is written, the caller reports an error
 *
 * Every create is `build(id)` = projectToFirestoreDoc with no existing doc: owner = uid,
 * members {}. No write here adds a members key to, or changes the owner of, a document that
 * exists (A-01).
 */
async function placeProject(
  uid: string,
  localId: string,
  build: (cloudId: string) => FirestoreProjectDoc,
): Promise<string> {
  const target = recordedCloudId(uid, localId) ?? localId
  const createUnderNewId = async () => {
    const newId = crypto.randomUUID()
    // Recorded before the write: if the write lands but its answer is lost, the next click
    // still finds this id instead of making another copy.
    recordCloudId(uid, localId, newId)
    await saveProjectImmediate(newId, build(newId))
    return newId
  }

  let existing: FirestoreProjectDoc | null
  try {
    existing = await readProjectFromServer(target)
  } catch (err) {
    if (!isPermissionDenied(err)) throw err
    try {
      await saveProjectImmediate(target, build(target))
      return target
    } catch (createErr) {
      if (!isPermissionDenied(createErr)) throw createErr
      return createUnderNewId()
    }
  }
  if (existing === null) {
    await saveProjectImmediate(target, build(target))
    return target
  }
  if (existing.owner === uid) {
    await saveProjectUpdateImmediate(target, build(target))
    return target
  }
  return createUnderNewId()
}

/**
 * Migrate all local data to Firestore.
 * - Each project becomes a Firestore document with denormalized sprints.
 * - Dataset-level _originRef and _changeLog are copied per-project.
 * - Each project is placed by `placeProject`: under its own id when it can be, else a new one.
 * - A retry after a partial failure reaches the documents the earlier attempt wrote, so it makes
 *   no copies; the recorded ids are forgotten once an upload succeeds in full.
 */
export async function migrateLocalToCloud(
  uid: string,
  profile: FirestoreProfileDoc
): Promise<MigrationResult> {
  const result: MigrationResult = {
    projectsUploaded: 0,
    projectsSkipped: 0,
    settingsUploaded: false,
    errors: [],
    reassigned: [],
  }

  const projectState = useProjectStore.getState()
  const settingsState = useSettingsStore.getState()
  const { projects, sprints, _originRef, _changeLog } = projectState
  const originRef = _originRef || getWorkspaceId()
  // v0.50.0: each project this upload writes, under the id it has in the cloud (a new one when
  // another account holds its own: placeProject). Only these projects' tile colours and archives go up.
  const uploaded: { localId: string; cloudId: string }[] = []

  // Append migration event to changelog
  const migrationLog = appendChangeLogEntry(_changeLog, {
    op: 'import',
    entity: 'dataset',
    source: 'cloud-migration',
  })

  // Upload profile first.
  // ⚠️ A failed profile write is logged, never added to result.errors (v0.54.6). Every caller
  // treats a non-empty result.errors as a failed migration, and UploadConfirmPanel then keeps the
  // mode local after every project below has already been uploaded. The profile row is not the
  // user's data: writeUserProfile rewrites it on every auth resolution, and logs its own failures
  // the same way. Settings and tile-colour failures still go in result.errors, on purpose.
  try {
    await upsertProfile(uid, profile)
  } catch (err) {
    console.error('Profile upload failed:', err)
  }

  // Upload each project
  for (const project of projects) {
    // ⚠️ REMAP THE SPRINTS WHENEVER THE ID IS REASSIGNED.
    // projectToFirestoreDoc:28 selects sprints with `s.projectId === project.id`. Handing it the
    // reassigned project alongside the untouched store array matched NOTHING, so the document
    // uploaded with `sprints: []` while `projectsUploaded++` still reported success, and the empty
    // cloud doc then replaced the local sprint history for good (useCloudSync's data-loss guard
    // counts PROJECTS). `import-utils.ts:694` already remaps on its own id mint.
    const build = (cloudId: string) =>
      projectToFirestoreDoc(
        { ...project, id: cloudId },
        sprints
          .filter((s) => s.projectId === project.id)
          .map((s) => (s.projectId === cloudId ? s : { ...s, projectId: cloudId })),
        uid,
        undefined, // every create is a new document: owner uid, members {} (A-01)
        originRef,
        migrationLog,
      )
    try {
      const cloudId = await placeProject(uid, project.id, build)
      result.projectsUploaded++
      uploaded.push({ localId: project.id, cloudId })
      if (cloudId !== project.id) result.reassigned.push(project.name)
    } catch (err) {
      result.errors.push(`Failed to upload project "${project.name}": ${err}`)
    }
  }

  // Upload settings. The seven ordinary fields never carry the map (Brief 20 trap 3); the tile
  // colours and archives go in their own write, and settings count as uploaded only once both
  // have landed.
  try {
    const settingsDoc = settingsToFirestoreDoc(settingsState)
    await saveSettingsImmediate(uid, settingsDoc)
    // ⚠️ Immediate and awaited, never the debounced write: a failure must land in
    // result.errors, which keeps the mode local (UploadConfirmPanel). A debounced write would
    // fail after the switch with no error, and the first cloud load would then replace the
    // local map with the cloud's — every colour and archive lost, reported as a success.
    //
    // Exactly the uploaded projects' entries, each under its cloud id, both fields masked (a
    // field the local entry lacks is cleared there). Every other cloud entry stays as it is, and
    // no other local entry goes up: a cloud→local switch keeps the map, so it can hold a cloud
    // account's entries under live cloud ids.
    try {
      await uploadProjectPrefs(
        uid,
        uploaded.map(({ localId, cloudId }) => ({
          projectId: cloudId,
          pref: projectPrefOf(settingsState.projectPrefs, localId),
        })),
      )
      result.settingsUploaded = true
    } catch (err) {
      result.errors.push(`Tile colours and archive upload failed: ${err}`)
    }
  } catch (err) {
    result.errors.push(`Settings upload failed: ${err}`)
  }

  if (result.errors.length === 0) clearRecordedCloudIds(uid)
  return result
}
