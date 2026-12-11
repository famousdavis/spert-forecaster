// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// Firestore document schemas and Firebase-related types

import type { Sprint, ProductivityAdjustment, Milestone } from '@/shared/types'
import type { ChangeLogEntry } from '@/shared/state/storage'
import type { ProjectPrefField, ProjectPrefs } from '@/shared/lib/project-prefs'

export type ProjectRole = 'editor' | 'viewer'
export type StorageMode = 'local' | 'cloud'

export const SCHEMA_VERSION = 1

// --- Firestore Document Schemas ---

export interface FirestoreProjectDoc {
  // Core data (maps to Project + denormalized sprints)
  name: string
  unitOfMeasure: string
  sprintCadenceWeeks?: number
  projectStartDate?: string
  projectFinishDate?: string
  firstSprintStartDate?: string
  productivityAdjustments?: ProductivityAdjustment[]
  milestones?: Milestone[]
  sprints: Sprint[]
  createdAt: string
  /** ISO 8601, or absent when no instant was recoverable. See ./updated-at. */
  updatedAt?: string

  // Ownership & sharing
  owner: string
  members: Record<string, ProjectRole>

  // Academic integrity (per-project in cloud mode)
  _originRef?: string
  _changeLog?: ChangeLogEntry[]

  schemaVersion: number
}

export interface FirestoreSettingsDoc {
  autoRecalculate: boolean
  trialCount: number
  defaultChartFontSize: string
  defaultCustomPercentile: number
  defaultCustomPercentile2: number
  defaultResultsPercentiles: number[]
  // Optional for backward compatibility — pre-v0.31.0 docs won't have this field.
  // firestoreDocToSettings coerces missing/empty/invalid to ['truncatedNormal'].
  distributionsEnabled?: string[]
  // v0.50.0: this person's tile colours and archived projects, keyed by project id. Never in
  // SETTINGS_MERGE_FIELDS: it is written entry by entry (saveProjectPrefs, uploadProjectPrefs),
  // so an ordinary settings save never touches it. Read through sanitizeProjectPrefs.
  projectPrefs?: ProjectPrefs
  // ACCT26 (v0.56.0, contract §3.1, D24 W-Q2, F6): Export Attribution and the project order are the account's while
  // signed in. Export Attribution is saved with the seven fields above (SETTINGS_MERGE_FIELDS), once the account's
  // settings have been read; W-Q2 fills an EMPTY one. `projectOrder` is never in SETTINGS_MERGE_FIELDS: it is written
  // alone, masked, only by the person's reorder (saveProjectOrder) and a ticked move. The settings collection has no
  // field allowlist.
  exportName?: string
  exportId?: string
  projectOrder?: string[]
  // theme NOT synced (per-device preference)
}

export interface FirestoreProfileDoc {
  displayName: string
  email: string
  // Suite-wide schema field; null when the OAuth provider returns no avatar.
  // Use `?? null` at all call sites — never undefined.
  photoURL: string | null
  lastSignIn: string
}

// --- Suite-wide custom event payload ---

/**
 * Payload for the `spert:models-changed` CustomEvent, dispatched by the claim
 * module (`claimPendingInvitations.ts`) when the claimPendingInvitations
 * callable answers with one or more rows. The rows are every SPERT app's, as
 * the server returns them, unfiltered. Consumed by useInvitationLanding, which
 * files them as `claimed` (rows for this app) or `claimed_elsewhere`.
 *
 * The event name `spert:models-changed` is a suite-wide contract — do not
 * rename in any SPERT app.
 */
export interface SpertModelsChangedDetail {
  claimed: { appId: string; modelId: string; modelName: string }[]
}

/**
 * The claim's other answer (v0.54.4, WI-3): dispatched by the claim module
 * exactly when `spert:models-changed` is not, that is, when the callable
 * answered with no rows (`none`) or rejected (`error`, keyed by code, never by
 * the server's message). Declared once, here, so the dispatcher and the
 * listener cannot spell it differently. Suite-wide name, shared with
 * MyScrumBudget (v0.38.1).
 */
export const INVITE_CLAIM_SETTLED_EVENT = 'spert:invite-claim-settled'
export type InviteClaimSettledDetail =
  | { outcome: 'none'; email: string | null }
  | { outcome: 'error'; code: string }

// --- Bulk invitation types ---

export type InvitationStatus = 'pending' | 'accepted' | 'revoked' | 'expired'

/**
 * One row of `spertsuite_invitations`. Schema is shared across SPERT apps,
 * so fields like `isVoting` (AHP-only) appear here for parity even though
 * Forecaster never sets them to anything other than `false`.
 *
 * `*At` fields are stored in Firestore as Timestamps and coerced to millis
 * by the listPendingInvites loader.
 */
export interface PendingInvite {
  tokenId: string
  modelId: string
  modelName: string
  inviteeEmail: string
  role: 'editor' | 'viewer'
  isVoting: boolean
  inviterUid: string
  inviterName: string
  inviterEmail: string
  status: InvitationStatus
  createdAt: number
  expiresAt: number
  acceptedAt?: number
  lastEmailSentAt: number
  emailSendCount: number
  updatedAt: number
}

// --- Cloud Function callable I/O ---

export interface SendInvitationEmailInput {
  // Hardcoded literal — NOT TOS_APP_ID. The two app-id strings differ
  // ('spertforecaster' vs 'spert-forecaster') and registering the wrong one
  // with the callable will fail the appId allowlist check.
  appId: 'spertforecaster'
  modelId: string
  emails: string[]
  role: 'editor' | 'viewer'
  // Forecaster has no voting model — always false.
  isVoting: false
}

export interface SendInvitationEmailResult {
  added: string[]
  invited: string[]
  failed: { email: string; reason: string }[]
}

export interface ClaimPendingInvitationsResult {
  claimed: { appId: string; modelId: string; modelName: string }[]
}

export interface RevokeInviteResult {
  revoked: true
}

export interface ResendInviteResult {
  resent: true
  emailSendCount: number
}

// --- Sync Bus Event Types ---

export type SyncEvent =
  | { type: 'project:save'; projectId: string }
  | { type: 'project:delete'; projectId: string }
  | {
      type: 'project:import'
      // Brief 39 — the import's whole cloud footprint, and nothing else:
      // the projects it added, copied, replaced or updated (saved), and the
      // projects it removed (deleted): for Replace all, every project the file
      // lacks. A merge import deletes nothing: since v0.54.10 a replace keeps
      // the existing id, so its sharing stays without being written (A-01 D1).
      savedIds: string[]
      deletedIds: string[]
    }
  | { type: 'settings:save' }
  /**
   * v0.50.0: tile colour or archive changed, for these (project id, field) pairs only. Its own
   * event, never `settings:save`: the cloud write is per entry, and its type does not start
   * with `project:`, so it is not held before the first cloud load (holdBeforeBaseline) — the
   * cloud-loading panel covers every control that emits it until then.
   */
  | { type: 'prefs:save'; changes: { projectId: string; field: ProjectPrefField }[] }
  /**
   * ACCT26 (D24 F6): the person reordered the projects. Signed in, the sync writes the shown list to the account's
   * `projectOrder`, masked to that field. Nothing else sends it: never a settle.
   */
  | { type: 'order:save' }
  /**
   * The AI pairing must drop its uploaded snapshot.
   *
   * Emitted from the CALL SITES that clear the projects, not from inside
   * clearProjectsOnSignOut: the action itself documents that it does not emit,
   * and it could not distinguish its callers anyway. There are four — sign-out,
   * both cloud→local switches, and useCloudSync's account-change clear (Brief
   * 39), which ends the previous account's pairing as a sign-out does. The
   * discriminant is what decides whether the pairing survives — a sign-out
   * ends the session entirely, while a cloud→local switch keeps it and removes
   * only the snapshot.
   */
  | { type: 'ai:session-teardown'; reason: 'signout' | 'mode-switch' }

// --- Collection Names ---

export const COLLECTIONS = {
  projects: 'spertforecaster_projects',
  settings: 'spertforecaster_settings',
  profiles: 'spertforecaster_profiles',
  // Cross-app profile mirror, written alongside `profiles` on every sign-in.
  // Read only as a display fallback — see getProjectMembers.
  suiteProfiles: 'spertsuite_profiles',
} as const

// --- Project Member Info (for sharing UI) ---

export interface ProjectMember {
  uid: string
  email: string
  displayName: string
  role: ProjectRole | 'owner'
  /**
   * Only on the owner row of a HELD project (v0.54.2): one whose `owner` names no
   * account (isHeldOwner), so no owner is shown. uid, email and displayName are ''.
   */
  held?: true
}
