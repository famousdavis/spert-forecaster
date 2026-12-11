// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// What the signed-in user may do to each project (Brief 39). The cloud's rules
// already enforce it; this mirrors them so the app never offers a change the
// cloud will refuse.
//
// ⚠️ The role is DERIVED, never stored in a project document: from each cloud
// document's `owner` and `members` (useCloudSync), held in the project store's
// transient `projectRoles` map, never persisted and never written.

import { NON_OWNER_DELETE_TEXT, VIEW_ONLY_SAVE_TEXT } from '@/shared/firebase/firestore-errors'
import { useSessionStore } from '@/features/account/lib/session-store'

/** The signed-in user's role on one project in a cloud view. */
export type CloudRole = 'owner' | 'editor' | 'viewer'

/**
 * What the app lets the user do to one project. ACCT26 (v0.56.0) removed `not-in-cloud`: signed in, the store holds
 * only the account's projects (the zero-project guard that kept this browser's projects in an account's view is gone).
 */
export type ProjectAccess = CloudRole

/**
 * The role a cloud document gives `uid`. Owner wins over any `members` entry.
 * A member entry other than 'editor' — 'viewer', or a value this app does not
 * know — reads as 'viewer': it fails closed.
 */
export function roleFromDoc(doc: { owner?: unknown; members?: unknown }, uid: string): CloudRole {
  if (doc.owner === uid) return 'owner'
  const members = doc.members
  const entry = typeof members === 'object' && members !== null ? (members as Record<string, unknown>)[uid] : undefined
  return entry === 'editor' ? 'editor' : 'viewer'
}

/**
 * The access the app grants to one project.
 *
 * - Signed out (and restoring): full access (`owner`); there are no roles (ACCT26).
 * - Signed in before the account's first load has succeeded: `owner` too. The
 *   project tabs are behind the loading state, and Brief 40's hold keeps every
 *   project write unsent.
 * - Signed in, loaded: the project's entry — its role in the latest view. A
 *   project with NO entry is one this browser is creating and no view contains
 *   yet: `owner`.
 */
export function resolveAccess(s: {
  signedIn: boolean
  cloudDataLoaded: boolean
  entry: ProjectAccess | undefined
}): ProjectAccess {
  if (!s.signedIn || !s.cloudDataLoaded) return 'owner'
  return s.entry ?? 'owner'
}

/** May change the project's content (everything but its sharing). */
export const canEditProject = (access: ProjectAccess): boolean => access === 'owner' || access === 'editor'

/** May delete the project — and so may be offered anything that deletes it. */
export const canDeleteProject = (access: ProjectAccess): boolean => access === 'owner'

/**
 * May be offered Leave project (A-01): a member who is not the owner. `access` is the role
 * roleFromDoc derived from the document's `owner` FIELD and `members`, so an entry in `members`
 * reading 'owner' never makes this false, and the owner field always does. Never for
 * a project with no entry (one this browser is creating). The caller also requires a settled
 * signed-in session and an account load that has succeeded.
 */
export const canLeaveProject = (access: ProjectAccess | undefined): boolean => access === 'editor' || access === 'viewer'

/**
 * Holding this project blocks Replace all: a Replace all would delete it, and
 * the cloud refuses that to anyone but its owner.
 */
export const blocksReplaceAll = (access: ProjectAccess): boolean => access === 'editor' || access === 'viewer'

/** The access for one project from store state, outside React (store guards, the import). */
export function accessFromState(
  state: { cloudDataLoaded: boolean; projectRoles: Record<string, ProjectAccess> },
  projectId: string,
): ProjectAccess {
  return resolveAccess({
    signedIn: useSessionStore.getState().status === 'signedIn',
    cloudDataLoaded: state.cloudDataLoaded,
    entry: state.projectRoles[projectId],
  })
}

/** Two role maps hold the same entries. */
export function sameRoles(a: Record<string, ProjectAccess>, b: Record<string, ProjectAccess>): boolean {
  const keysA = Object.keys(a)
  return keysA.length === Object.keys(b).length && keysA.every((id) => a[id] === b[id])
}

/**
 * Replace all is blocked while ANY held project blocks it (Brief 39). One
 * predicate for the store's refusal and the import preview's initial mode
 * (V9); ProjectsTab composes the same `blocksReplaceAll` reactively.
 */
export function replaceAllBlockedIn(state: {
  projects: { id: string }[]
  cloudDataLoaded: boolean
  projectRoles: Record<string, ProjectAccess>
}): boolean {
  return state.projects.some((p) => blocksReplaceAll(accessFromState(state, p.id)))
}

// Owner-approved wording (Brief 39 §7, T8, 2026-10-08). The reason Replace all
// data is unavailable, and the store's refusal if one is attempted anyway.
export const REPLACE_ALL_SHARED_TEXT =
  "Replace all data isn't available while your list includes projects shared with you: it would delete them, and only their owners can. Choose Merge into workspace instead."

/**
 * What the store's guard says when it refuses a user's change (Brief 39, V2):
 * the click raced a role change and reached a control the UI had not yet
 * disabled. Called only for a change the access forbids.
 *
 * ⚠️ G1–G3 ARE the cloud-refusal texts (`firestore-errors.ts`), one string
 * each: a refusal reads the same whether the guard or the cloud made it.
 */
export function guardRefusalText(change: 'edit' | 'delete', access: ProjectAccess): string {
  void access
  return change === 'delete' ? NON_OWNER_DELETE_TEXT : VIEW_ONLY_SAVE_TEXT
}
