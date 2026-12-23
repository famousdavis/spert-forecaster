// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

'use client'

import { useAiConnectivityContext } from '../AiConnectivityProvider'
import { useConnectAiLaunch } from '../ConnectAiLaunchProvider'
import { ConnectAiConsentModal } from './ConnectAiConsentModal'
import { ConnectAiPanel } from './ConnectAiPanel'

/**
 * The two windows Connect AI opens. Outside the navigation row, whose groups hold only navigation items; each gives
 * focus back to the control there when it closes.
 */
export function ConnectAiWindows() {
  const connectivity = useAiConnectivityContext()
  const launch = useConnectAiLaunch()
  if (!connectivity || !launch) return null
  // Read when a window closes (useDialogFocus), so it needs no memo.
  const returnFocusTo = () => launch.buttonRef.current

  return (
    <>
      <ConnectAiConsentModal
        open={launch.consentOpen}
        onCancel={launch.cancelConsent}
        onConfirm={launch.confirmConsent}
        returnFocusTo={returnFocusTo}
      />
      <ConnectAiPanel
        open={launch.panelOpen}
        onClose={launch.closePanel}
        sessionState={connectivity.sessionState}
        onChangePermissions={connectivity.changePermissions}
        onDisconnect={connectivity.stopSession}
        returnFocusTo={returnFocusTo}
      />
    </>
  )
}
