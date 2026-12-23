// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

'use client'

// What the Connect AI entry point shows, shared by its three places in the shell: the control in the navigation row
// (ConnectAiNavItem), the two windows (ConnectAiWindows) and the notice in the notices slot (ConnectAiStartNotice).
//
// It owns no connection: the session is AiConnectivityProvider's, above it. Without that provider the value is null
// and all three render nothing.
//
// One session follows whichever project is viewed, so the control means "an assistant is paired to this browser" and
// names no project.

import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { useProjectStore } from '@/shared/state/project-store'
import { useUnarchivedProjects } from '@/shared/state/viewed-project'
import { useAiConnectivityContext } from './AiConnectivityProvider'
import { AI_CONSENT_KEY, AI_CONSENT_VERSION } from './constants'
import type { StartOutcome } from './hooks/useAiConnectivity'
import { connectAiUnavailableReason } from './lib/unavailable-reason'

/** Why the last press did not start a session, as far as the app can tell. */
export type StartProblem = 'failed' | 'offline' | 'elsewhere'

interface ConnectAiLaunch {
  /** A session is live: the control reads "AI". */
  live: boolean
  /** Why there is nothing to connect to, or null. Never set while a session is live, so Disconnect stays in reach. */
  unavailableReason: string | null
  press: () => void
  /** The control: where focus goes when either window closes, also after a click that moves no focus (Safari). */
  buttonRef: RefObject<HTMLButtonElement | null>
  startProblem: StartProblem | null
  dismissProblem: () => void
  consentOpen: boolean
  cancelConsent: () => void
  confirmConsent: (consentRead: boolean) => void
  panelOpen: boolean
  closePanel: () => void
}

const ConnectAiLaunchContext = createContext<ConnectAiLaunch | null>(null)

/** The recorded consent at the current version, or null: then the consent window asks. */
function readConsentRecord(): { read?: boolean } | null {
  try {
    const stored = JSON.parse(localStorage.getItem(AI_CONSENT_KEY) ?? 'null') as
      | { version?: number; read?: boolean }
      | null
    return stored?.version === AI_CONSENT_VERSION ? stored : null
  } catch {
    return null
  }
}

interface ConnectAiLaunchProviderProps {
  /** The project list is not known yet (AppShell's `awaitingCloud`). */
  projectsWait: boolean
  children: ReactNode
}

export function ConnectAiLaunchProvider({ projectsWait, children }: ConnectAiLaunchProviderProps) {
  const connectivity = useAiConnectivityContext()
  const unarchived = useUnarchivedProjects().length
  const total = useProjectStore((state) => state.projects.length)
  const [consentOpen, setConsentOpen] = useState(false)
  const [panelOpen, setPanelOpen] = useState(false)
  const [startProblem, setStartProblem] = useState<StartProblem | null>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)

  const live = !!connectivity?.sessionState.sessionActive
  const startSession = connectivity?.startSession
  const unavailableReason = live ? null : connectAiUnavailableReason({ unarchived, total, waiting: projectsWait })

  /** Start a session, then the panel. A start that did not begin closes the consent window: the notice is behind it. */
  const begin = useCallback(async (consentRead: boolean) => {
    if (!startSession) return
    const report = (problem: StartProblem) => {
      setConsentOpen(false)
      setStartProblem(problem)
    }
    // A Firestore write does not settle offline, so a start would show nothing until the browser is back online.
    if (navigator.onLine === false) return report('offline')
    let late = false
    let outcome: StartOutcome
    try {
      outcome = await startSession(consentRead, () => {
        late = true
        report('failed')
      })
    } catch (err) {
      console.error('[AI] Start failed:', err)
      outcome = 'failed'
    }
    if (outcome === 'starting') return // the earlier press's start goes on, and reports for itself
    if (outcome === 'failed' || outcome === 'elsewhere') {
      if (!late) report(outcome) // late: already said, and perhaps dismissed since
      return
    }
    setConsentOpen(false)
    if (outcome === 'stopped') return // by a sign-out or Disconnect: not a failure
    setStartProblem(null)
    // After the time limit the user has been told and may be doing something else: the control turns to "AI" and
    // nothing opens by itself.
    if (!late) setPanelOpen(true)
  }, [startSession])

  /**
   * A live session opens the panel; a browser that has already consented at the current version starts at once and goes
   * to the panel; anything else asks for consent. The middle branch is why re-pairing after a page reload does not
   * ask again. It needs the consent record alone: a stored session that could not be resumed is gone, the choice is
   * not. Disconnect and sign-out remove the record.
   */
  const press = useCallback(() => {
    if (unavailableReason !== null) return
    setStartProblem(null)
    if (live) {
      setPanelOpen(true)
      return
    }
    const record = readConsentRecord()
    if (record) void begin(record.read ?? false)
    else setConsentOpen(true)
  }, [begin, live, unavailableReason])

  const dismissProblem = useCallback(() => setStartProblem(null), [])
  const cancelConsent = useCallback(() => setConsentOpen(false), [])
  const confirmConsent = useCallback((consentRead: boolean) => void begin(consentRead), [begin])
  const closePanel = useCallback(() => setPanelOpen(false), [])

  const hasConnectivity = connectivity !== null
  const value = useMemo<ConnectAiLaunch | null>(
    () => (hasConnectivity
      ? {
          live, unavailableReason, press, buttonRef, startProblem, dismissProblem,
          consentOpen, cancelConsent, confirmConsent, panelOpen, closePanel,
        }
      : null),
    [
      hasConnectivity, live, unavailableReason, press, startProblem, dismissProblem,
      consentOpen, cancelConsent, confirmConsent, panelOpen, closePanel,
    ],
  )

  return <ConnectAiLaunchContext.Provider value={value}>{children}</ConnectAiLaunchContext.Provider>
}

/** Null when no provider is mounted (a subtree rendered alone in a test): then its readers render nothing. */
export function useConnectAiLaunch(): ConnectAiLaunch | null {
  return useContext(ConnectAiLaunchContext)
}
