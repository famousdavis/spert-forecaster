// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/** Suite-wide AI privacy notice (shared across SPERT apps). */
export const AI_PRIVACY_URL = 'https://spertsuite.com/ai-privacy'

/** Session id for the current AI pairing, if any. */
export const AI_SESSION_ID_KEY = 'spert_forecaster_ai_session_id'

/**
 * The session this browser created: its id with the server's `createdAt`, as
 * `{id, seconds, nanoseconds}` in one value. Only this session is resumed (see
 * lib/ai-session-record.ts).
 */
export const AI_SESSION_CREATED_KEY = 'spert_forecaster_ai_session_created'

/** Recorded consent, so a returning browser can resume without re-prompting. */
export const AI_CONSENT_KEY = 'spert_forecaster_ai_consent'

/**
 * When the server cannot be reached to end a session (e.g. offline), the session
 * id is parked here so the teardown can be retried on the next load / when back
 * online / at the next sign-in or sign-out, and so the user can be told the AI
 * may still have access until then. Holds the session id, or several separated
 * by commas.
 */
export const AI_TEARDOWN_PENDING_KEY = 'spert_forecaster_ai_teardown_pending'

/**
 * Sessions the server is being asked to end, with no answer yet: ids only,
 * separated by commas. Written before the request, so a page closed during it
 * leaves the next load something to finish. Apart from AI_TEARDOWN_PENDING_KEY,
 * because the notice shows whatever is there, in every tab.
 */
export const AI_ENDING_KEY = 'spert_forecaster_ai_ending'

/**
 * Bump when the consent copy changes materially enough to need re-acceptance.
 *
 * 2 (v0.57.3): the consent window now says that by pressing Connect you agree to
 * the Terms of Service, and says more exactly when the copy is deleted and when
 * the connection expires. A choice recorded under 1 was made without those words,
 * so it no longer counts: Read Mode reads as off, and a new connection asks again.
 */
export const AI_CONSENT_VERSION = 2

/** Firestore's document limit is 1 MB; 900 KB leaves headroom for metadata. */
export const SNAPSHOT_BYTE_BUDGET = 900_000

/** Most recent N sprints carried in the snapshot; velocityStats covers them all. */
export const MAX_SNAPSHOT_SPRINTS = 60

/** Effect B's debounce. Bypassed on a project switch and on a run starting. */
export const SNAPSHOT_DEBOUNCE_MS = 2_000

/** Effect C's cadence. The server treats a browser as connected for 90 s. */
export const HEARTBEAT_INTERVAL_MS = 30_000

/**
 * How long a start may run before the user is told it did not start. The start
 * itself is not cancelled: a Firestore write does not settle while the server is
 * unreachable, and it may still land.
 */
export const START_LIMIT_MS = 10_000

/** Session lifetime, refreshed by every heartbeat. */
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000

/**
 * Length caps on user-authored text carried into the snapshot.
 *
 * These bound what a *user* can put in the payload. They are not a defence
 * against another writer: the rule on the snapshot limits a write to the
 * `current` document of a session with Read Mode on, to four fields and to an
 * expiry at most 8 days ahead. It checks neither who writes nor these lengths.
 */
export const SNAPSHOT_TEXT_CAPS = {
  projectName: 200,
  unitOfMeasure: 100,
  milestoneName: 200,
  adjustmentName: 200,
  adjustmentReason: 500,
} as const
