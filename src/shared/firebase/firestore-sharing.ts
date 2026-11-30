// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// Project sharing operations — find users, add/remove members, manage roles.

import {
  collection,
  doc,
  getDoc,
  getDocs,
  updateDoc,
  query,
  where,
  limit,
  runTransaction,
  deleteField,
  type DocumentReference,
} from 'firebase/firestore'
import { db } from './config'
import { COLLECTIONS, type ProjectRole, type ProjectMember, type FirestoreProfileDoc } from './types'

type SharingResult = { success: boolean; error?: string }

type OwnerVerification =
  | { ok: true; projectRef: DocumentReference }
  | { ok: false; result: SharingResult }

/** Verify that the current user is the owner of a project. Returns projectRef on success. */
async function verifyProjectOwner(
  projectId: string,
  currentUid: string
): Promise<OwnerVerification> {
  const projectRef = doc(db!, COLLECTIONS.projects, projectId)
  const projectSnap = await getDoc(projectRef)
  if (!projectSnap.exists()) {
    return { ok: false, result: { success: false, error: 'Project not found' } }
  }
  const projectData = projectSnap.data()
  if (projectData.owner !== currentUid) {
    return { ok: false, result: { success: false, error: 'Only the project owner can perform this action' } }
  }
  return { ok: true, projectRef }
}

/**
 * Find a user by email address. Returns null if not found or invalid.
 *
 * The `limit(1)` is load-bearing, not just an optimization: the
 * `spertforecaster_profiles` Firestore rule constrains `list` to
 * `request.query.limit <= 1`, so an unbounded query here is rejected with
 * PERMISSION_DENIED. Email is unique per profile, so one result is sufficient.
 * Do not remove it. (This is the legacy single-email share path, reachable
 * only when INVITATIONS_ENABLED is false; the constraint keeps it rule-safe
 * regardless of the flag.)
 */
export async function findUserByEmail(email: string): Promise<{ uid: string; profile: FirestoreProfileDoc } | null> {
  if (!db) return null
  const cleaned = email.toLowerCase().trim()
  if (!cleaned || cleaned.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleaned)) return null
  const q = query(
    collection(db, COLLECTIONS.profiles),
    where('email', '==', cleaned),
    limit(1)
  )
  const snap = await getDocs(q)
  if (snap.empty) return null
  const docSnap = snap.docs[0]!
  return { uid: docSnap.id, profile: docSnap.data() as FirestoreProfileDoc }
}

/** Share a project with another user by email. Only the project owner can share. */
export async function shareProject(
  currentUid: string,
  projectId: string,
  email: string,
  role: ProjectRole
): Promise<SharingResult> {
  if (!db) return { success: false, error: 'Firestore not available' }

  const verification = await verifyProjectOwner(projectId, currentUid)
  if (!verification.ok) return verification.result
  const { projectRef } = verification

  // Find target user
  const targetUser = await findUserByEmail(email)
  if (!targetUser) return { success: false, error: 'User not found. They must sign in to SPERT Forecaster first.' }
  if (targetUser.uid === currentUid) return { success: false, error: 'Cannot share with yourself' }

  // Add member
  try {
    await updateDoc(projectRef, {
      [`members.${targetUser.uid}`]: role,
    })
  } catch (err) {
    return { success: false, error: `Failed to update project: ${err}` }
  }

  return { success: true }
}

/**
 * Remove a member from a project. Three-guard transactional pattern (Lesson 50):
 *
 *   Guard 1 (pre-tx, fast-fail): caller cannot remove themselves.
 *   Guard 2 (in-tx, defense-in-depth): caller must still be the owner.
 *   Guard 3 (in-tx): the project owner cannot be removed (would brick the doc —
 *                    Firestore `list`/`get` rules require uid in members map +
 *                    owner field, and removing the owner from the doc passes
 *                    the `update` rule but produces a permanently-inaccessible
 *                    project).
 *
 * `verifyProjectOwner`'s pre-flight read is intentionally dropped here — Guard 2
 * inside the transaction provides the same check atomically. The helper remains
 * for `shareProject` and `updateMemberRole`, which still benefit from the early
 * return shape.
 *
 * Guards throw plain `Error` objects (no `.code` property). The catch block
 * surfaces `err.message` directly into `SharingResult.error`; UI callers must
 * NOT route through `mapInvitationError` (that pattern-matches `functions/*`
 * Cloud Function error codes).
 */
export async function removeProjectMember(
  currentUid: string,
  projectId: string,
  targetUid: string
): Promise<SharingResult> {
  if (!db) return { success: false, error: 'Firestore not available' }

  // Guard 1 — pre-transaction fast-fail. No Firestore read needed.
  if (targetUid === currentUid) {
    return { success: false, error: 'Cannot remove yourself from a project.' }
  }

  const projectRef = doc(db, COLLECTIONS.projects, projectId)
  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(projectRef)
      if (!snap.exists()) throw new Error('Project not found.')
      const data = snap.data()
      // Guard 2 — caller must be owner (defense-in-depth alongside Firestore rules).
      // UI is owner-gated, so this should never fire in practice.
      if (data.owner !== currentUid) {
        console.warn('[firestore-sharing] non-owner attempted remove — UI gating bypass?')
        throw new Error('Only the project owner can remove members.')
      }
      // Guard 3 — cannot remove the project owner.
      if (data.owner === targetUid) throw new Error('Cannot remove the project owner.')
      tx.update(projectRef, { [`members.${targetUid}`]: deleteField() })
    })
  } catch (err) {
    return { success: false, error: (err as Error).message }
  }

  return { success: true }
}

/**
 * A profile's `displayName` or `email`, as text, or '' (W4). Profiles are written
 * by their owner, and the rules check only who writes, not what: anything that
 * is not text would reach SharingSection's member row as a React child.
 */
const profileText = (value: unknown): string => (typeof value === 'string' ? value : '')

/**
 * The marker the SPERT admin tool's deletion scrub writes in place of a deleted
 * account's uid. It never writes it to `owner` (a hold writes ''), but an owner
 * reading it names no account either.
 */
export const DELETED_USER_MARKER = '[deleted-user]'

/**
 * Whether a project's `owner` names no account: the project is HELD (v0.54.2).
 * When the admin tool deletes the account that owns a shared project, it can
 * hold the project, `owner: ''`, until a new owner is chosen; its collaborators
 * keep their access, and nobody can change its sharing. Anything that is not a
 * non-empty string counts too (W4: the document is read unchecked here).
 */
export function isHeldOwner(owner: unknown): boolean {
  return typeof owner !== 'string' || owner === '' || owner === DELETED_USER_MARKER
}

/**
 * Get all members of a project (including owner).
 *
 * Profile reads run in parallel via `Promise.allSettled` (Lesson 64). A single
 * rejected profile fetch (network blip, transient permission denial) substitutes
 * a placeholder member rather than throwing out of the whole list — the Sharing
 * UI must keep rendering the other members in that case. A fulfilled-but-missing
 * profile doc is the normal "profile not yet written" path and is NOT logged.
 *
 * ⚠️ v0.54.2 (F1): every profile read is made inside an async function, so that
 * `doc()` cannot throw out of the `map`. The SDK's `doc()` throws SYNCHRONOUSLY
 * for an id that leaves an odd path ('' and anything holding '/'), and one such
 * throw escaped before `allSettled` ran: the panel showed "Couldn't load sharing
 * details" to every member. A held project's owner is not read at all; its owner
 * row carries `held` instead.
 */
export async function getProjectMembers(projectId: string): Promise<ProjectMember[]> {
  if (!db) return []

  const projectRef = doc(db, COLLECTIONS.projects, projectId)
  const projectSnap = await getDoc(projectRef)
  if (!projectSnap.exists()) return []

  const projectData = projectSnap.data()
  const held = isHeldOwner(projectData.owner)
  const ownerUid: string = held ? '' : projectData.owner
  // W4: the members map is written by the project's owner, and a project can
  // list you without your say. Only its two roles are shown; anything else
  // shows as viewer, the role the rest of the app gives it (roleFromDoc).
  const membersMap: unknown = projectData.members
  const memberEntries: [string, ProjectRole][] =
    typeof membersMap === 'object' && membersMap !== null && !Array.isArray(membersMap)
      ? Object.entries(membersMap).map(([uid, role]) => [uid, role === 'editor' ? 'editor' : 'viewer'])
      : []

  // Fan out all profile reads in parallel. Order is preserved by index alignment
  // with `uids` so the final members array stays [owner, ...members in entry order].
  // A held owner is not read: its slot is settled as "no profile", never logged.
  const uids: string[] = [ownerUid, ...memberEntries.map(([uid]) => uid)]
  const profileResults = await Promise.allSettled(
    uids.map(async (uid, i) => (i === 0 && held ? null : getDoc(doc(db!, COLLECTIONS.profiles, uid))))
  )

  // Suite-wide fallback pass. COLLECTIONS.profiles is written by this app's own
  // sign-in, but the cross-app invitation Cloud Function resolves an invitee BY
  // their spertsuite_profiles doc and then writes only members.{uid} — it never
  // seeds a per-app profile. A member who has used another SPERT app but never
  // opened Forecaster therefore has no per-app profile, and SharingSection
  // renders `member.displayName || member.email`: both empty, so the row shows
  // a BLANK name rather than even a UID. Only the uids that actually missed are
  // re-read, together, so the parallel fan-out above keeps its O(1) wall-time.
  const missedIdx = profileResults.flatMap((r, i) =>
    r.status === 'fulfilled' && r.value !== null && !r.value.exists() ? [i] : []
  )
  const suiteByIdx = new Map<number, FirestoreProfileDoc>()
  if (missedIdx.length > 0) {
    const suiteResults = await Promise.allSettled(
      missedIdx.map(async (i) => getDoc(doc(db!, COLLECTIONS.suiteProfiles, uids[i]!)))
    )
    suiteResults.forEach((r, k) => {
      if (r.status === 'fulfilled' && r.value.exists()) {
        suiteByIdx.set(missedIdx[k]!, r.value.data() as FirestoreProfileDoc)
      }
    })
  }

  const resolveProfile = (uid: string, result: PromiseSettledResult<Awaited<ReturnType<typeof getDoc>> | null>, idx: number): FirestoreProfileDoc | null => {
    if (result.status === 'rejected') {
      console.warn(`[firestore-sharing] profile fetch failed for ${uid}:`, result.reason)
      return null
    }
    const snap = result.value
    if (snap === null) return null
    if (snap.exists()) return snap.data() as FirestoreProfileDoc
    return suiteByIdx.get(idx) ?? null
  }

  const ownerProfile = resolveProfile(ownerUid, profileResults[0]!, 0)
  const members: ProjectMember[] = [
    {
      uid: ownerUid,
      email: profileText(ownerProfile?.email),
      displayName: profileText(ownerProfile?.displayName),
      role: 'owner',
      ...(held ? { held: true as const } : {}),
    },
  ]

  memberEntries.forEach(([uid, role], i) => {
    const profile = resolveProfile(uid, profileResults[i + 1]!, i + 1)
    members.push({
      uid,
      email: profileText(profile?.email),
      displayName: profileText(profile?.displayName),
      role,
    })
  })

  return members
}

/** Update a member's role. Only the owner can change roles. */
export async function updateMemberRole(
  currentUid: string,
  projectId: string,
  targetUid: string,
  newRole: ProjectRole
): Promise<SharingResult> {
  if (!db) return { success: false, error: 'Firestore not available' }

  const verification = await verifyProjectOwner(projectId, currentUid)
  if (!verification.ok) return verification.result
  const { projectRef } = verification

  try {
    await updateDoc(projectRef, {
      [`members.${targetUid}`]: newRole,
    })
  } catch (err) {
    return { success: false, error: `Failed to update role: ${err}` }
  }

  return { success: true }
}
