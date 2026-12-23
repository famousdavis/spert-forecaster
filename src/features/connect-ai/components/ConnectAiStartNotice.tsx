// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

'use client'

import { useConnectAiLaunch, type StartProblem } from '../ConnectAiLaunchProvider'

const WORDS: Record<StartProblem, string> = {
  failed: "Connect AI couldn't start. Check your internet connection, then press Connect AI to try again.",
  /** Another tab is starting a session, or holds one this tab cannot join. */
  elsewhere: 'Connect AI is already running in another tab of this browser. Press Connect AI again in a moment, or use that tab.',
  offline: "You're offline, so Connect AI couldn't start. When you're back online, press Connect AI to try again.",
}

/**
 * An app-wide error notice in the frame's notices slot when pressing Connect AI did not start a session. It goes on
 * Dismiss, at the next press of Connect AI, and when a start succeeds after all.
 */
export function ConnectAiStartNotice() {
  const launch = useConnectAiLaunch()
  if (!launch?.startProblem) return null
  return (
    <div role="alert" className="sf-notice sf-notice--error">
      <p>{WORDS[launch.startProblem]}</p>
      <button type="button" onClick={launch.dismissProblem} className="sf-notice-dismiss">
        Dismiss
      </button>
    </div>
  )
}
