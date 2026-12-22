// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

'use client'

// The Connect AI entry point: a header button, plus the two modals it opens.
//
// SUITE PARITY IS THE POINT. SPERT Story Map (ProductLayout) and SPERT
// Scheduler (ProjectPage) both expose Connect AI as a persistent button in
// the working surface's header, with an identical state machine — the label
// flips "Connect AI" → "AI" once paired, and a dot appears that pulses blue
// while an assistant is actually connected. Forecaster shipped v0.37.x with
// this buried in a Settings section instead, which meant the user could not
// see the pairing status without leaving their work, and the panel looked
// nothing like its siblings. v0.38.0 brings it into line.
//
// Deliberately NOT reproduced from the siblings: they show the project name
// beside the indicator, because their whole app is scoped to one project.
// Forecaster's header is global and one session follows whichever project is
// being viewed, so the button means "an assistant is paired to this browser"
// — which is the honest claim, and adding a project name would imply a
// per-project pairing that does not exist.

import { useCallback, useRef, useState } from 'react'
import { isFirebaseAvailable } from '@/shared/firebase/config'
import { useIsClient } from '@/shared/hooks'
import { useUnarchivedProjects } from '@/shared/state/viewed-project'
import { useAiConnectivityContext } from '../AiConnectivityProvider'
import { AI_CONSENT_KEY, AI_CONSENT_VERSION } from '../constants'
import { ConnectAiConsentModal } from './ConnectAiConsentModal'
import { ConnectAiPanel } from './ConnectAiPanel'

/** The button's resting colours: the frame's muted token, then its text token on hover (tokens read, never copied). */
export const CONNECT_AI_AT_REST = 'text-(--sf-text-muted) hover:text-(--sf-text)'

export function ConnectAiLauncher() {
  const isClient = useIsClient()
  const connectivity = useAiConnectivityContext()
  // v0.50.0: UNARCHIVED projects. With every project archived there is no viewed project, and
  // startSession would refuse the start the button offers.
  const projectCount = useUnarchivedProjects().length
  const [showConsent, setShowConsent] = useState(false)
  const [showPanel, setShowPanel] = useState(false)
  const [startError, setStartError] = useState(false)
  // v0.50.4: where focus goes when either modal closes. A ref, not the element that had focus when
  // one opened: after Connect in the consent modal, the panel opens from nothing.
  const buttonRef = useRef<HTMLButtonElement>(null)
  const returnFocusTo = useCallback(() => buttonRef.current, [])

  const sessionState = connectivity?.sessionState
  const startSession = connectivity?.startSession

  /**
   * The siblings' click handler, ported.
   *
   * Three branches: an active session opens the panel; a browser that has
   * already consented at the current version starts SILENTLY and goes
   * straight to the panel; anything else asks for consent. The middle branch
   * is why re-pairing after a page reload does not re-prompt. It asks for the
   * consent record alone: a stored session that could not be resumed is gone,
   * the choice is not. Disconnect and sign-out remove the record.
   */
  const handleClick = useCallback(() => {
    if (!startSession) return
    setStartError(false)
    if (sessionState?.sessionActive) {
      setShowPanel(true)
      return
    }
    const stored = (() => {
      try {
        return JSON.parse(localStorage.getItem(AI_CONSENT_KEY) ?? 'null') as
          | { version?: number; read?: boolean }
          | null
      } catch {
        return null
      }
    })()
    if (stored?.version === AI_CONSENT_VERSION) {
      startSession(stored.read ?? false)
        .then((ok) => (ok ? setShowPanel(true) : setStartError(true)))
        .catch(() => setStartError(true))
      return
    }
    setShowConsent(true)
  }, [sessionState?.sessionActive, startSession])

  const handleConsentConnect = useCallback(
    async (consentRead: boolean) => {
      if (!startSession) return
      const ok = await startSession(consentRead)
      setShowConsent(false)
      if (ok) setShowPanel(true)
      else setStartError(true)
    },
    [startSession]
  )

  // Rendered only with Firebase configured AND at least one unarchived project to share.
  // The siblings cannot reach a no-project state — their headers live inside
  // a project — so a button that opens a dialog saying "create a project
  // first" would be a Forecaster-only wart.
  if (!isClient || !isFirebaseAvailable || !connectivity || projectCount === 0) return null

  const active = !!sessionState?.sessionActive

  // In the frame's utilities (FRAME26, v0.52.0), before the theme button and the chip: right-aligned, so the label's
  // flip to "AI" moves only this button's left edge, never the chip's. Its text is the frame's 13 / 18 (contract §4)
  // and, at rest, the frame's muted colour (4.84 : 1 on white, 6.82 on #101828), stepping to the text colour on hover.
  // Until v0.52.0 it was 12 px in gray-400 / gray-500, 2.60 and 3.67 : 1, under the 4.5 floor for text.
  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        onClick={handleClick}
        title={active ? 'AI session active' : 'Connect an AI assistant'}
        aria-label={active ? 'AI session active' : 'Connect an AI assistant'}
        className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[13px] leading-[18px] font-medium transition-colors ${
          active
            ? 'bg-blue-50 text-blue-600 dark:bg-blue-900/20 dark:text-blue-400'
            : CONNECT_AI_AT_REST
        }`}
      >
        {active && (
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              sessionState?.aiConnected ? 'animate-pulse bg-blue-500' : 'bg-gray-400'
            }`}
          />
        )}
        {active ? 'AI' : 'Connect AI'}
      </button>

      {startError && (
        <span className="text-[13px] leading-[18px] text-red-600 dark:text-red-400">
          Connection failed
        </span>
      )}

      <ConnectAiConsentModal
        open={showConsent}
        onCancel={() => setShowConsent(false)}
        onConfirm={(consentRead) => void handleConsentConnect(consentRead)}
        returnFocusTo={returnFocusTo}
      />

      {sessionState && connectivity && (
        <ConnectAiPanel
          open={showPanel}
          onClose={() => setShowPanel(false)}
          sessionState={sessionState}
          onChangePermissions={connectivity.changePermissions}
          onDisconnect={connectivity.stopSession}
          returnFocusTo={returnFocusTo}
        />
      )}
    </>
  )
}
