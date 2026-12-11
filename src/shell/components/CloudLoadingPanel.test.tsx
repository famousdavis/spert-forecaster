// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// What the project tabs show while the account restores or loads (ACCT26 §9.1, §9.4; the loading line is Brief 40's
// owner-approved wording), and AppShell's wiring of it.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { CloudLoadingPanel, PROJECT_DATA_TABS } from './CloudLoadingPanel'
import { awaitsAccount } from '@/features/account/lib/session-store'

afterEach(() => cleanup())

describe('U-P1 awaitsAccount (ACCT26; known-bad: no gate)', () => {
  it('waits signed in until the account\'s first load has succeeded, and while it is unreachable', () => {
    expect(awaitsAccount('signedIn', 'loading')).toBe(true)
    expect(awaitsAccount('signedIn', 'unreachable')).toBe(true)
    expect(awaitsAccount('signedIn', 'ready')).toBe(false)
  })
  it('waits while restoring', () => {
    expect(awaitsAccount('restoring', 'loading')).toBe(true)
  })
  it('never waits signed out', () => {
    expect(awaitsAccount('signedOut', 'loading')).toBe(false)
  })
  it('gates the three project tabs and leaves Settings and About usable', () => {
    expect([...PROJECT_DATA_TABS].sort()).toEqual(['forecast', 'projects', 'sprint-history'])
  })
})

const handlers = () => ({ onRetryLoad: vi.fn(), onRetryRestore: vi.fn(), onContinue: vi.fn() })
const buttons = () => screen.queryAllByRole('button').map((b) => b.textContent)

describe('U-P2 the waiting body (ACCT26: §9.1, §9.4, the frame\'s loading state)', () => {
  it('loading: the one approved line (Brief 40), no buttons, as a polite status', () => {
    render(<CloudLoadingPanel wait="loading" {...handlers()} />)
    expect(screen.getByRole('status').getAttribute('aria-live')).toBe('polite')
    expect(screen.getByTestId('cloud-load-message').textContent).toBe('Loading your projects from the cloud…')
    expect(buttons()).toEqual([])
  })

  it('timeout (§9.1): the module\'s words; Try again restarts the wait, Continue without signing in continues', () => {
    const h = handlers()
    render(<CloudLoadingPanel wait="timeout" {...h} />)
    expect(screen.getByRole('alert').textContent).toBe("Couldn't check your sign-in.Try againContinue without signing in")
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    fireEvent.click(screen.getByRole('button', { name: 'Continue without signing in' }))
    expect([h.onRetryRestore.mock.calls.length, h.onContinue.mock.calls.length, h.onRetryLoad.mock.calls.length]).toEqual([1, 1, 0])
  })

  it('unreachable (§9.4): the module\'s words with the inline mark, and Try again wakes the retry at once', () => {
    const h = handlers()
    render(<CloudLoadingPanel wait="unreachable" {...h} />)
    const alert = screen.getByRole('alert')
    expect(alert.querySelector('p')!.textContent).toBe("Couldn't reach your account. SPERT® Forecaster will keep trying.")
    expect([...alert.querySelectorAll('span')].map((m) => [m.textContent, m.className])).toEqual([['®', 'sf-mark sf-mark--inline']])
    expect(buttons()).toEqual(['Try again'])
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect([h.onRetryLoad.mock.calls.length, h.onRetryRestore.mock.calls.length]).toEqual([1, 0])
  })
})

describe('U-P3 AppShell wiring (structural; known-bad: the panel unwired)', () => {
  const SOURCE = readFileSync(join(import.meta.dirname, 'AppShell.tsx'), 'utf8')
  // Anchored to whole lines (v0.50.2): unanchored, `{false && awaitingCloud && …}`,
  // `{!awaitingCloud && …}` and `const awaitingCloud = false && awaitsFirstCloudLoad(…)` (now `awaitsAccount`) all passed.
  it('renders the panel instead of a project tab while the first load is outstanding', () => {
    expect(SOURCE).toMatch(/^\s*const accountLoad = accountLoadOf\(\{ cloudDataLoaded, cloudLoadRetrying, cloudLoadError \}\)$/m)
    // FX5: signed out, the body waits too while the store's memory is not this browser's records.
    expect(SOURCE).toMatch(/^\s*const browserUnread = useBrowserProjectsUnread\(\)$/m)
    expect(SOURCE).toMatch(/^\s*const awaitingCloud = awaitsAccount\(status, accountLoad\) \|\| browserStoreWaits\(status, browserUnread\)$/m)
    // v0.52.0: the frame keeps the heading row above the panel, so the gate is an `if` around the panel's body, and
    // the tabs' own bodies come only after it (the `switch`). FX6: the panel is built once (`waitBody`), only while
    // the body waits (FX17: or Settings' account-held sections do), and the gate's panel is that body.
    expect(SOURCE).toMatch(/^\s*const waitBody = awaitingCloud \|\| settingsHeld \? \($/m)
    expect(SOURCE).toMatch(/^\s*if \(awaitingCloud && PROJECT_DATA_TABS\.has\(activeTab\)\) \{$/m)
    const built = SOURCE.search(/^\s*const waitBody = awaitingCloud \|\| settingsHeld \? \($/m)
    const element = SOURCE.indexOf('<CloudLoadingPanel', built)
    const gate = SOURCE.search(/^\s*if \(awaitingCloud && PROJECT_DATA_TABS\.has\(activeTab\)\) \{$/m)
    const panel = SOURCE.indexOf('const panel = <div className="sf-below">{waitBody}</div>', gate)
    const tabs = SOURCE.indexOf('switch (activeTab)', gate)
    expect([built > -1, element > built, gate > element, panel > gate, tabs > panel]).toEqual([true, true, true, true, true])
  })
  it('FX6, FX17: Settings gets the same waiting body for Export Projects and for its account-held sections', () => {
    expect(SOURCE).toContain('<SettingsTab projectsWait={awaitingCloud ? waitBody : null} settingsWait={settingsHeld ? waitBody : null} />')
    expect(SOURCE).toMatch(/^\s*const settingsHeld = useBrowserSettingsHeld\(\)$/m)
  })
  it('hands the panel the wait state, the load retry, the restore retry and Continue without signing in', () => {
    const panel = SOURCE.slice(SOURCE.indexOf('<CloudLoadingPanel'), SOURCE.indexOf('/>', SOURCE.indexOf('<CloudLoadingPanel')))
    expect(panel).toContain('wait={wait}')
    expect(panel).toContain('onRetryLoad={requestCloudLoadRetry}')
    expect(panel).toContain('onRetryRestore={retryRestore}')
    expect(panel).toContain('onContinue={() => void continueWithoutSigningIn()}')
    // The timeout only while restoring; unreachable only signed in (structural, whole lines).
    expect(SOURCE).toMatch(/^\s*const wait: AccountWait = status === 'restoring' && restoreTimedOut$/m)
    expect(SOURCE).toMatch(/^\s*: status === 'signedIn' && accountLoad === 'unreachable' \? 'unreachable' : 'loading'$/m)
  })
  it('CONTROL — the source was read, and a false claim fails', () => {
    expect(SOURCE.length).toBeGreaterThan(1000)
    expect(SOURCE).not.toMatch(/awaitsAccount\('signedOut'/)
  })
})
