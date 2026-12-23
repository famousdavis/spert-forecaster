// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

'use client'

import { isFirebaseAvailable } from '@/shared/firebase/config'
import { useIsClient } from '@/shared/hooks'
import { useAiConnectivityContext } from '../AiConnectivityProvider'
import { useConnectAiLaunch } from '../ConnectAiLaunchProvider'

/** The dot: 6 × 6 px, 6 px before "AI" (`.sf-tab` has no gap), the same in every suite app that has Connect AI. */
const DOT = 'mr-1.5 h-1.5 w-1.5 rounded-full'

/**
 * Connect AI in the navigation row, immediately left of Settings on every page (FRAME-CONTRACT §7).
 *
 * It looks like Settings: the frame's `.sf-tab`, with no size, weight or colour of its own, also while a session is
 * live. It opens a window, not a screen, so it never carries aria-current and has no number shortcut.
 *
 * ⚠️ ONE button in every state, and nothing beside it: only its attributes and children change, so keyboard focus
 * survives a change of state, and the row's group holds only navigation items.
 *
 * With nothing to connect to it is `aria-disabled`, never `disabled`: Tab still reaches it, and its title says why.
 * Its accessible name is its visible words (WCAG 2.5.3), so it has no aria-label; the title describes it.
 */
export function ConnectAiNavItem() {
  // Firebase is never available on the server, so the control appears once the page is live in the browser. The row's
  // group is right-aligned and this is its first item, so nothing beside it moves.
  const isClient = useIsClient()
  const connected = useAiConnectivityContext()?.sessionState.aiConnected
  const launch = useConnectAiLaunch()
  if (!isClient || !isFirebaseAvailable || !launch) return null

  const { live, unavailableReason, press, buttonRef } = launch
  return (
    <button
      ref={buttonRef}
      type="button"
      onClick={press}
      aria-disabled={unavailableReason === null ? undefined : 'true'}
      title={unavailableReason ?? (live ? 'AI session active' : 'Connect an AI assistant')}
      className="sf-tab"
    >
      {live && (
        <span
          aria-hidden="true"
          className={`${DOT} ${connected ? 'animate-pulse bg-(--sf-accent)' : 'bg-(--sf-text-muted)'}`}
        />
      )}
      {live ? 'AI' : 'Connect AI'}
    </button>
  )
}
