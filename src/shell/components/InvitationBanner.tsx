// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

'use client'

import { Suspense } from 'react'
import { useInvitationLanding, type InvitationState } from '@/features/auth/hooks/useInvitationLanding'
import { claimedElsewhereMessage } from '@/features/auth/lib/claim-wording'
import { useAuth } from '@/shared/providers/AuthProvider'
import { useIsClient } from '@/shared/hooks/useIsClient'
import { useStorageModeStore } from '@/shared/state/storage-mode-store'
import { SignInButtons } from '@/features/auth/components/SignInButtons'

type VisibleState = Exclude<InvitationState, 'idle'>

/** The frame notice variant for each state (`spert-frame.css`). */
const VARIANT: Record<VisibleState, string> = {
  pre_auth: 'sf-notice--info',
  claiming: 'sf-notice--info',
  claimed: 'sf-notice--success',
  claimed_elsewhere: 'sf-notice--success',
  failed: 'sf-notice--caution',
}

const CLAIMING_MESSAGE = 'Verifying invitation…'

interface Landing {
  state: VisibleState
  claimedNames: string[]
  claimedElsewhereApps: string[]
  failureMessage: string | null
}

/** The sentence announced by the live region for each state after sign-in; pre_auth announces nothing. */
function announcement({ state, claimedNames, claimedElsewhereApps, failureMessage }: Landing): string {
  if (state === 'claiming') return CLAIMING_MESSAGE
  if (state === 'claimed') return `You've been added to: ${claimedNames.join(', ')}`
  if (state === 'claimed_elsewhere') return claimedElsewhereMessage(claimedElsewhereApps)
  if (state === 'failed') return failureMessage ?? ''
  return ''
}

function PreAuthContent({ isFirebaseAvailable }: { isFirebaseAvailable: boolean }) {
  return (
    <>
      <p>
        You&apos;ve been invited to collaborate on a project. Sign in with the
        email address that received this invitation.
      </p>
      {isFirebaseAvailable ? (
        // O8 / Lesson 56: no inner max-w-md wrapper — nesting another
        // width constraint orphans the SignInButtons.
        <SignInButtons fullLabel />
      ) : (
        <p>
          Cloud sign-in is unavailable in this build.
        </p>
      )}
    </>
  )
}

function ClaimedContent({ names, localMode }: { names: string[]; localMode: boolean }) {
  return (
    <>
      <p>
        You&apos;ve been added to: <strong>{names.join(', ')}</strong>
      </p>
      {localMode && (
        <p className="text-xs">
          Switch to Cloud Storage in Settings to view this project.
        </p>
      )}
    </>
  )
}

/**
 * The landing banner for bulk invitations, one frame notice whose variant
 * follows the hook's state (v0.54.4, WI-3):
 *
 *   idle               — renders nothing
 *   pre_auth           — `--info`, with sign-in CTAs (SignInButtons keeps the
 *                        ToS consent gate and provider-logo styling)
 *   claiming           — `--info`, "Verifying invitation…"
 *   claimed            — `--success`, "You've been added to: …"; in local
 *                        storage mode also the "Switch to Cloud Storage" hint
 *   claimed_elsewhere  — `--success`, the claim landed in another SPERT app
 *   failed             — `--caution`, the hook's `failureMessage`
 *
 * One root element for every visible state, so a scoped `aria-live` region
 * survives each transition and announces it (R8): the result of a claim
 * arrives without any page change. The notice root's class is the frame's.
 *
 * Renders nothing until hydration is over (`useIsClient`), so the server's
 * empty markup and the browser's first render always agree (v0.54.5).
 *
 * Inner content is wrapped in `<Suspense fallback={null}>` because
 * useInvitationLanding calls `useSearchParams()`, which Next.js requires to
 * be inside a Suspense boundary in App Router builds.
 */
function InvitationBannerInner() {
  const { state, claimedNames, claimedElsewhereApps, failureMessage, dismiss } = useInvitationLanding()
  const { isFirebaseAvailable } = useAuth()
  const mode = useStorageModeStore((s) => s.mode)
  // v0.54.5: nothing until the page is running in the browser. The hook reads the invite key from sessionStorage on
  // its first render, which the server cannot do, so a server-rendered banner would always be empty and the browser's
  // first render would not match it. In production `/` is prerendered and this Suspense boundary renders only in the
  // browser anyway; under `next dev` the page is server-rendered per request, and that mismatch was logged there.
  const isClient = useIsClient()

  if (!isClient || state === 'idle') return null

  // The frame's notice box (FRAME26, v0.52.0): one box at the full column width for every notice in every app. The
  // variant gives the box and the text colours. The "✕" keeps its own look (never `.sf-notice-dismiss`), anchored to
  // the box by absolute positioning; the inner content keeps pr-6 so text doesn't slide under it. Invited (before
  // sign-in) has its own "✕"; the four states after sign-in share one.
  return (
    <div className={`sf-notice ${VARIANT[state]} relative`}>
      {state === 'pre_auth' ? (
        <button
          type="button"
          onClick={dismiss}
          aria-label="Dismiss invitation banner"
          className="absolute top-2 right-2 text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200 cursor-pointer"
        >
          ✕
        </button>
      ) : (
        <button
          type="button"
          onClick={dismiss}
          aria-label="Dismiss"
          className="absolute top-2 right-2 text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200 cursor-pointer"
        >
          ✕
        </button>
      )}
      <div className={`flex-1 pr-6 ${state === 'pre_auth' ? 'space-y-3' : 'space-y-2'}`}>
        {state === 'pre_auth' && <PreAuthContent isFirebaseAvailable={isFirebaseAvailable} />}
        {state === 'claiming' && <p>{CLAIMING_MESSAGE}</p>}
        {state === 'claimed' && <ClaimedContent names={claimedNames} localMode={mode === 'local'} />}
        {state === 'claimed_elsewhere' && <p>{claimedElsewhereMessage(claimedElsewhereApps)}</p>}
        {state === 'failed' && <p>{failureMessage}</p>}
      </div>
      <span aria-live="polite" className="sr-only" data-testid="invitation-live">
        {announcement({ state, claimedNames, claimedElsewhereApps, failureMessage })}
      </span>
    </div>
  )
}

export function InvitationBanner() {
  return (
    <Suspense fallback={null}>
      <InvitationBannerInner />
    </Suspense>
  )
}
