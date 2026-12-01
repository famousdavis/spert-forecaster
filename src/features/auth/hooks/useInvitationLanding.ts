// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

'use client'

import { useEffect, useState, useCallback, useRef } from 'react'
import { useSearchParams, usePathname, useRouter } from 'next/navigation'
import { useAuth } from '@/shared/providers/AuthProvider'
import { useStorageModeStore } from '@/shared/state/storage-mode-store'
import { useProjectStore } from '@/shared/state/project-store'
import { INVITATIONS_ENABLED } from '@/lib/feature-flags'
import {
  INVITE_CLAIM_SETTLED_EVENT,
  type InviteClaimSettledDetail,
  type SpertModelsChangedDetail,
} from '@/shared/firebase/types'
import { THIS_APP_ID, appDisplayName, describeClaimFailure, displayModelName } from '@/features/auth/lib/claim-wording'
// Side-effect import: captureInviteTokenFromUrl runs once at module load and
// populates sessionStorage before this hook's lazy useState initializer reads
// SESSION_KEY (Lessons 58 + 66).
import { SESSION_KEY } from '@/features/auth/lib/inviteCapture'

const CLAIM_GRACE_MS = 30_000

export type InvitationState = 'idle' | 'pre_auth' | 'claiming' | 'claimed' | 'claimed_elsewhere' | 'failed'

interface UseInvitationLandingResult {
  state: InvitationState
  /** This app's project names (`claimed`). */
  claimedNames: string[]
  /** Display names of the apps a claim landed in instead (`claimed_elsewhere`), de-duplicated in claim order. */
  claimedElsewhereApps: string[]
  /** The `failed` state's sentence; null in every other state. */
  failureMessage: string | null
  dismiss: () => void
}

type ClaimedRows = SpertModelsChangedDetail['claimed']
type ClaimFiling =
  | { state: 'claimed'; names: string[] }
  | { state: 'claimed_elsewhere'; apps: string[] }

/**
 * Files a `spert:models-changed` answer. The server claims every SPERT app's
 * pending invitations for the address and returns them all, so the filter
 * key is the callable's appId (`THIS_APP_ID`), never the consent id. Any row
 * for this app is `claimed`; a blank name shows as "Untitled" (R9, v0.54.5:
 * before, an answer whose rows for this app were all nameless was dropped, and
 * the claim that had worked was reported 30 s later as "couldn't confirm").
 * `null` means no rows at all.
 */
function fileClaimedRows(rows: ClaimedRows): ClaimFiling | null {
  if (rows.length === 0) return null
  const mine = rows.filter((r) => r.appId === THIS_APP_ID)
  if (mine.length > 0) return { state: 'claimed', names: mine.map((r) => displayModelName(r.modelName)) }
  return { state: 'claimed_elsewhere', apps: [...new Set(rows.map((r) => appDisplayName(r.appId)))] }
}

/** The sign-in edges: pre_auth → claiming on sign-in; claiming → idle on sign-out (R2). Anything else stays. */
function authEdge(state: InvitationState, signedIn: boolean): 'claiming' | 'idle' | null {
  if (state === 'pre_auth' && signedIn) return 'claiming'
  if (state === 'claiming' && !signedIn) return 'idle'
  return null
}

function hasInviteKey(): boolean {
  try {
    return sessionStorage.getItem(SESSION_KEY) !== null
  } catch {
    return false
  }
}

function consumeInviteKey(): void {
  try {
    sessionStorage.removeItem(SESSION_KEY)
  } catch {
    // sessionStorage unavailable — nothing to consume.
  }
}

/**
 * Drives the InvitationBanner for the bulk-invitation landing flow
 * (six states since v0.54.4, WI-3):
 *
 *   idle               — nothing to show
 *   pre_auth           — invite key captured (URL or sessionStorage); not signed in
 *   claiming           — signed in; AuthProvider has asked the server to claim
 *   claimed            — rows for this app ("You've been added to …")
 *   claimed_elsewhere  — rows, none for this app (accepted in another SPERT app)
 *   failed             — the claim answered with no rows, was refused, or never
 *                        answered within 30 s; `failureMessage` says which
 *
 * Initial state comes from a `useState` lazy initializer (Lesson 66); the URL
 * token was captured at module load (Lesson 58).
 *
 * Effects:
 *
 *   1. URL strip + cloud-mode flip on first mount (unchanged): strips
 *      `?invite=` via `router.replace`, and switches to cloud mode when the
 *      local store is empty (F4 gate / Lesson 28). `hasRunRef` guards re-runs.
 *
 *   2. The sign-in edges (`authEdge`): pre_auth → claiming when `user` is set;
 *      claiming → idle, consuming the key, when `user` goes null (sign-out
 *      mid-claim, R2), so the next person in this tab inherits nothing.
 *
 *   3. The 30-second timer, from `claiming`. The last resort, not the failure
 *      channel: every answer the server gives settles the banner through 4 or
 *      5 in one round trip. The timer fires only when no answer came (Firebase
 *      unavailable, the kill switch off, a call that never returned), and goes
 *      to `failed` with wording that says so. It consumes the key.
 *
 *   4. `spert:models-changed`: NOT gated on the invite key (R1). Forecaster has
 *      always shown "You've been added" to a sign-in without the link (test N1),
 *      and every sentence it can now show is true for that person too. Rows for
 *      this app → claimed, naming only those; rows, none for this app →
 *      claimed_elsewhere. Consumes the key when one is held.
 *
 *   5. `spert:invite-claim-settled` (no rows, or a rejection): gated on the
 *      invite KEY, never on the state (R1), because a sign-in without the link
 *      must never be told that no invitation was found. The key, not the
 *      state, because the claim fires before `setUser`, so the answer can
 *      arrive while the hook is still in `pre_auth`. Consumes the key.
 *
 * Handlers capture only stable setters (deps=[], Lesson 27); their logic is in
 * the module-level functions above.
 *
 * Known limitations:
 *   - C1: setMode('cloud') only when localProjectCount === 0. Users with
 *     local content must migrate via Settings → Storage Mode to see the shared
 *     project. The banner shows a hint.
 *   - C3: a signed-in user who opens an invite sent to a different address
 *     now sees "No pending invitation was found for <their address>"
 *     (v0.54.4); before, the banner vanished after 30 seconds without a word.
 *   - N9: capture-once design prevents handling a second invite link in the
 *     same session. Workaround: hard refresh.
 *   - R7: with two Forecaster tabs open at a first sign-in, both tabs claim;
 *     the server lets one win. If a tab without the key wins, it shows
 *     "added", and the tab holding the key is told no invitation was found.
 */
export function useInvitationLanding(): UseInvitationLandingResult {
  const { user, isFirebaseAvailable } = useAuth()
  const searchParams = useSearchParams()
  const pathname = usePathname()
  const router = useRouter()

  const [state, setState] = useState<InvitationState>(() => {
    if (typeof window === 'undefined') return 'idle' // SSR guard
    if (!INVITATIONS_ENABLED) return 'idle'
    return hasInviteKey() ? 'pre_auth' : 'idle'
  })

  const [claimedNames, setClaimedNames] = useState<string[]>([])
  const [claimedElsewhereApps, setClaimedElsewhereApps] = useState<string[]>([])
  // The claim's settlement, when one arrived. null in `failed` means the timer
  // fired first. The sentence is derived at render (describeClaimFailure).
  const [settled, setSettled] = useState<InviteClaimSettledDetail | null>(null)
  const hasRunRef = useRef(false)

  const dismiss = useCallback(() => {
    if (typeof window !== 'undefined') consumeInviteKey()
    setState('idle')
    setClaimedNames([])
    setClaimedElsewhereApps([])
    setSettled(null)
  }, [])

  // Effect 1: URL-strip + cloud-mode flip on first mount.
  useEffect(() => {
    if (!INVITATIONS_ENABLED) return
    if (typeof window === 'undefined') return
    if (hasRunRef.current) return
    hasRunRef.current = true

    // Strip the `?invite=` param if it's still in the URL. Capture has
    // already persisted the token to sessionStorage at module load.
    if (searchParams.get('invite')) {
      const params = new URLSearchParams(searchParams.toString())
      params.delete('invite')
      const newUrl = params.size > 0 ? `${pathname}?${params.toString()}` : pathname
      router.replace(newUrl, { scroll: false })
    }

    // O6 / Lesson 28: only auto-flip when the user has nothing to lose
    // locally. Users with local content must migrate via Settings → Storage
    // Mode to see the shared project — the InvitationBanner shows a hint
    // for that case in its `claimed` render branch.
    if (state === 'pre_auth' && isFirebaseAvailable) {
      const localProjectCount = useProjectStore.getState().projects.length
      if (localProjectCount === 0) {
        useStorageModeStore.getState().setMode('cloud')
      }
    }
  }, [searchParams, pathname, router, isFirebaseAvailable, state])

  // Effect 2: the sign-in edges.
  useEffect(() => {
    if (!INVITATIONS_ENABLED) return
    const next = authEdge(state, user !== null)
    if (next === null) return
    if (next === 'idle') consumeInviteKey()
    // eslint-disable-next-line react-hooks/set-state-in-effect -- a discrete state-machine edge driven by sign-in / sign-out, not a cascading render
    setState(next)
  }, [state, user])

  // Effect 3: the 30-second last resort, from `claiming`.
  useEffect(() => {
    if (state !== 'claiming') return
    const timeout = setTimeout(() => {
      consumeInviteKey()
      setSettled(null)
      setState('failed')
    }, CLAIM_GRACE_MS)
    return () => clearTimeout(timeout)
  }, [state])

  // Effect 4: rows claimed (ungated, R1).
  useEffect(() => {
    if (!INVITATIONS_ENABLED) return
    if (typeof window === 'undefined') return

    const handler = (e: Event) => {
      const filing = fileClaimedRows((e as CustomEvent<SpertModelsChangedDetail>).detail?.claimed ?? [])
      if (filing === null) return
      consumeInviteKey()
      if (filing.state === 'claimed') setClaimedNames(filing.names)
      else setClaimedElsewhereApps(filing.apps)
      setState(filing.state)
    }

    window.addEventListener('spert:models-changed', handler)
    return () => window.removeEventListener('spert:models-changed', handler)
  }, [])

  // Effect 5: no rows, or refused (gated on the invite key, never the state, R1).
  useEffect(() => {
    if (!INVITATIONS_ENABLED) return
    if (typeof window === 'undefined') return

    const handler = (e: Event) => {
      if (!hasInviteKey()) return
      const detail = (e as CustomEvent<InviteClaimSettledDetail>).detail
      if (!detail) return
      consumeInviteKey()
      setSettled(detail)
      setState('failed')
    }

    window.addEventListener(INVITE_CLAIM_SETTLED_EVENT, handler)
    return () => window.removeEventListener(INVITE_CLAIM_SETTLED_EVENT, handler)
  }, [])

  const failureMessage = state === 'failed' ? describeClaimFailure(settled) : null

  return { state, claimedNames, claimedElsewhereApps, failureMessage, dismiss }
}
