// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// For tests only (never imported by the app): Connect AI's three places as the shell mounts them, without the shell.
import { AiConnectivityProvider } from '../AiConnectivityProvider'
import { ConnectAiLaunchProvider } from '../ConnectAiLaunchProvider'
import { ConnectAiNavItem } from './ConnectAiNavItem'
import { ConnectAiStartNotice } from './ConnectAiStartNotice'
import { ConnectAiWindows } from './ConnectAiWindows'

export function ConnectAiPlaces({ projectsWait = false }: { projectsWait?: boolean }) {
  return (
    <AiConnectivityProvider>
      <ConnectAiLaunchProvider projectsWait={projectsWait}>
        <ConnectAiNavItem />
        <ConnectAiStartNotice />
        <ConnectAiWindows />
      </ConnectAiLaunchProvider>
    </AiConnectivityProvider>
  )
}
