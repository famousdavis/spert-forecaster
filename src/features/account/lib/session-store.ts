// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { useSyncExternalStore } from 'react'
import { create } from 'zustand'
import { hasHint } from './keys'

/**
 * The session (ACCOUNT-CONTRACT §9.1; BUILD-SPEC §8). Signing in means the account (D1): there is no storage mode.
 *
 * - `restoring`: the hint says a session lives here; the frame is drawn, the body waits (I10), bounded at 8 s;
 * - `signedOut`: this browser's projects;
 * - `signedIn`: the account's projects, once SETTLED (auth reported AND the Terms check finished).
 *
 * `uid` is the settled signed-in uid, else null. Page memory only; the AuthProvider is the only writer.
 */
export type AccountStatus = 'restoring' | 'signedOut' | 'signedIn'
/** The account's first load (§9.4): `unreachable` while it fails and is retried with no click. */
export type AccountLoad = 'loading' | 'ready' | 'unreachable'

/** The build has Firebase config. Readable on the server too: Next.js inlines `NEXT_PUBLIC_*` at build. */
export function envFirebaseConfigured(): boolean {
  return !!process.env.NEXT_PUBLIC_FIREBASE_API_KEY && !!process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID
}

/** The status a page starts in: restoring only with the hint and Firebase (§9.1); no Firebase → signed out. */
export function initialStatus(): AccountStatus {
  if (typeof window === 'undefined') return envFirebaseConfigured() ? 'restoring' : 'signedOut'
  return envFirebaseConfigured() && hasHint() ? 'restoring' : 'signedOut'
}

interface SessionState {
  status: AccountStatus
  uid: string | null
}

export const useSessionStore = create<SessionState>()(() => ({ status: initialStatus(), uid: null }))

export function setSession(status: AccountStatus, uid: string | null): void {
  const s = useSessionStore.getState()
  if (s.status !== status || s.uid !== uid) useSessionStore.setState({ status, uid })
}

/** The server renders `restoring` iff Firebase is configured, else `signedOut`; the client then reads the store. */
const serverStatus = (): AccountStatus => (envFirebaseConfigured() ? 'restoring' : 'signedOut')

export function useAccountStatus(): AccountStatus {
  return useSyncExternalStore(useSessionStore.subscribe, () => useSessionStore.getState().status, serverStatus)
}

/** The settled signed-in uid, outside React. */
export function signedInUid(): string | null {
  const s = useSessionStore.getState()
  return s.status === 'signedIn' ? s.uid : null
}

/** The account's load state from the project store's first-load flags. */
export function accountLoadOf(s: {
  cloudDataLoaded: boolean
  cloudLoadRetrying: boolean
  cloudLoadError: { code: string } | null
}): AccountLoad {
  if (s.cloudDataLoaded) return 'ready'
  return s.cloudLoadRetrying || s.cloudLoadError !== null ? 'unreachable' : 'loading'
}

/**
 * Settled signed out, but the project store's memory is not this browser's records (`browserProjectsUnread()` in
 * `persistTarget.ts`): a store still awaiting its decision (after "Continue without signing in" only if auth could not
 * answer, FX15; or storage refused its move, FX14), a labelled store the router could not move, or a reset not yet read
 * back. The router drops every write then, so the page shows the waiting body, never an editable list.
 */
export function browserStoreWaits(status: AccountStatus, browserUnread: boolean): boolean {
  return status === 'signedOut' && browserUnread
}

/**
 * Imports (the crosslink receiver included) may run (F4): settled signed out with this browser's records in memory
 * (FX5), or signed in with the account loaded. Never while restoring, and never while the account's first load is
 * outstanding or failing.
 */
export function importsReady(status: AccountStatus, load: AccountLoad, browserUnread: boolean): boolean {
  return (status === 'signedOut' && !browserUnread) || (status === 'signedIn' && load === 'ready')
}

/** The project body waits (the frame's loading state, §9.1, §9.4): restoring, or signed in before the first load. */
export function awaitsAccount(status: AccountStatus, load: AccountLoad): boolean {
  return status === 'restoring' || (status === 'signedIn' && load !== 'ready')
}

/** Tests only. */
export function resetSessionForTests(status: AccountStatus = 'signedOut', uid: string | null = null): void {
  useSessionStore.setState({ status, uid })
}
