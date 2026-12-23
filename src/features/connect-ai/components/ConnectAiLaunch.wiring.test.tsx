// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// WHERE THE CONNECTION IS OWNED — a wiring test, not a behaviour test.
//
// v0.37.0 shipped with useAiConnectivity called from the component that
// renders the Connect AI controls, and that component lived in the Settings
// tab. AppShell renders tabs conditionally, so leaving Settings unmounted the
// hook: the snapshot publisher and the heartbeat both stopped, and an AI kept
// reading the snapshot from before whatever the user did next. Found by a
// production smoke; invisible to every behaviour test, because those render
// the hook directly where it never unmounts.
//
// The controls moved to the header in v0.38.0 and to the navigation row in
// v0.57.0, which makes the failure less likely to recur but no less possible.
// This assertion is deliberately structural: if one of the three places
// (the row, the windows, the notice) or the state they share owned a connection
// of its own, it would render its button with no connectivity provider above it.
// Each consumes one from context, so it renders nothing. That distinction is the
// whole defect, and nothing about the hook's own behaviour can express it.

import { vi } from 'vitest'

vi.mock('@/shared/firebase/config', () => ({
  db: { __fake: true },
  functionsInstance: { __fake: true },
  isFirebaseAvailable: true,
  auth: null,
}))

// If a place calls the hook directly, this mock is what it gets — a
// fully "connected" session, which would render the button and make the
// assertion fail loudly rather than by accident.
vi.mock('../hooks/useAiConnectivity', () => ({
  useAiConnectivity: () => ({
    sessionState: {
      sessionActive: true, aiConnected: true, consentRead: true, sessionId: 'fake-session', codeUsed: null,
    },
    startSession: vi.fn(),
    stopSession: vi.fn(),
    changePermissions: vi.fn(),
  }),
}))

import { describe, it, expect, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { useProjectStore } from '@/shared/state/project-store'
import { useSettingsStore } from '@/shared/state/settings-store'
import { AiConnectivityProvider } from '../AiConnectivityProvider'
import { ConnectAiLaunchProvider } from '../ConnectAiLaunchProvider'
import { ConnectAiNavItem } from './ConnectAiNavItem'
import { ConnectAiStartNotice } from './ConnectAiStartNotice'
import { ConnectAiWindows } from './ConnectAiWindows'
import { ConnectAiPlaces } from './connect-ai.testkit'

function seedProjects(count: number) {
  useProjectStore.setState({
    projects: Array.from({ length: count }, (_, i) => ({
      id: `p${i}`,
      name: `Project ${i}`,
      unitOfMeasure: 'points',
      sprintCadenceWeeks: 2 as const,
      firstSprintStartDate: '2026-01-05',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    })),
    sprints: [],
    viewingProjectId: count > 0 ? 'p0' : null,
    forecastInputs: {},
    burnUpConfigs: {},
  })
}

beforeEach(() => {
  seedProjects(1)
  useSettingsStore.setState({ projectPrefs: {} })
})

describe('the places do not own the connection', () => {
  it('render NOTHING without a connectivity provider above them', () => {
    // The load-bearing assertion: a place that called useAiConnectivity itself would render
    // here, because the mock reports an active session.
    const { container } = render(
      <ConnectAiLaunchProvider projectsWait={false}>
        <ConnectAiNavItem />
        <ConnectAiStartNotice />
        <ConnectAiWindows />
      </ConnectAiLaunchProvider>
    )
    expect(container.innerHTML).toBe('')
  })

  it('render nothing without the launch provider either', () => {
    const { container } = render(
      <AiConnectivityProvider>
        <ConnectAiNavItem />
        <ConnectAiStartNotice />
        <ConnectAiWindows />
      </AiConnectivityProvider>
    )
    expect(container.innerHTML).toBe('')
  })

  it('MUST-DIFFER: with both, the row reads the live session', () => {
    render(<ConnectAiPlaces />)
    expect(screen.getByRole('button', { name: 'AI' })).toBeTruthy()
  })
})
