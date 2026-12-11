// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

'use client'

import type { ReactNode } from 'react'
import { useSettingsStore, TRIAL_COUNT_OPTIONS, type TrialCount } from '@/shared/state/settings-store'
import { useTheme, type Theme } from '@/shared/hooks/useTheme'
import { ExportProjectsSection } from './ExportProjectsSection'
import { ExportAttributionSection } from './ExportAttributionSection'
import { ChartDefaultsSection } from './ChartDefaultsSection'
import { useAccountHeldEditable } from '@/features/account/lib/accountHeld'
import { QuietWait } from '@/features/account/components/AccountBody'

import { descriptionClass, labelClass, sectionHeaderClass, selectClass } from './settingsStyles'

const THEME_OPTIONS: { value: Theme; label: string }[] = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'system', label: 'System' },
]

/**
 * `projectsWait`: while the project list waits (restoring, the account loading or unreachable, or this browser's store
 * held), the waiting body Export Projects shows instead of a list (FX6; I11, §9.4). Null when the list may show.
 *
 * `settingsWait`: signed out while this browser's settings are held (`useBrowserSettingsHeld`, FX17), the waiting body
 * each account-held section (Simulation, Chart Defaults, Export Attribution) shows instead of its fields, whose edits
 * the router would drop. The per-device fields (Notifications, Appearance) stay. Null when the fields may show.
 *
 * FX20: the page announces its waiting line once. The first waiting body (Simulation's, or Export Projects' when only
 * the project list waits) carries the live region; every repeat is shown inside `QuietWait`, the same words with none.
 */
export function SettingsTab({ projectsWait = null, settingsWait = null }: { projectsWait?: ReactNode; settingsWait?: ReactNode } = {}) {
  const {
    autoRecalculate,
    setAutoRecalculate,
    trialCount,
    setTrialCount,
    suppressLocalStorageWarning,
    setSuppressLocalStorageWarning,
  } = useSettingsStore()

  const { theme, setTheme } = useTheme()
  // ACCT26 (BUILD-SPEC §7): signed in, every setting the account holds is read-only until the account's settings have
  // been read. The local-storage caution and the theme are this device's, never disabled.
  const locked = !useAccountHeldEditable()

  // FX20: a repeat of a waiting body already shown above, without its live region.
  const quiet = (wait: ReactNode): ReactNode => (wait == null ? null : <QuietWait>{wait}</QuietWait>)

  return (
    // The page's `h1` "Settings" is the frame's heading row, rendered by AppShell above this (v0.52.0); the 800 px
    // width is this element's own, inside the capped body (X4, 896 px).
    <div className="space-y-8 max-w-[800px]">
      <p className="text-sm text-spert-text-muted dark:text-gray-400 italic">
        Global preferences for simulation and display
      </p>

      {/* Simulation Settings */}
      <section>
        <h3 className={sectionHeaderClass}>Simulation</h3>
        {settingsWait ?? <div className="space-y-5">
          {/* Auto-recalculate */}
          <div className="flex items-start gap-3">
            <input
              type="checkbox"
              id="autoRecalculate"
              checked={autoRecalculate}
              disabled={locked}
              onChange={(e) => setAutoRecalculate(e.target.checked)}
              className="mt-1 rounded border-gray-300 dark:border-gray-500 cursor-pointer"
            />
            <div>
              <label htmlFor="autoRecalculate" className={`${labelClass} cursor-pointer`}>
                Auto-recalculate
              </label>
              <p className={descriptionClass}>
                Runs the forecast by itself as soon as a project has what it needs, and again whenever an input changes.
              </p>
            </div>
          </div>

          {/* Trial count */}
          <div>
            <div className="flex items-center gap-3">
              <label htmlFor="trialCount" className={labelClass}>
                Number of simulations
              </label>
              <select
                id="trialCount"
                value={trialCount}
                disabled={locked}
                onChange={(e) => setTrialCount(Number(e.target.value) as TrialCount)}
                className={selectClass}
              >
                {TRIAL_COUNT_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
            <p className={descriptionClass}>
              More trials produce smoother distributions but take longer. Each distribution runs this many trials.
            </p>
          </div>
        </div>}
      </section>

      {/* Notifications */}
      <section>
        <h3 className={sectionHeaderClass}>Notifications</h3>
        <div className="space-y-5">
          <div className="flex items-start gap-3">
            <input
              type="checkbox"
              id="warnLocalStorage"
              checked={!suppressLocalStorageWarning}
              onChange={(e) => setSuppressLocalStorageWarning(!e.target.checked)}
              className="mt-1 rounded border-gray-300 dark:border-gray-500 cursor-pointer"
            />
            <div>
              <label htmlFor="warnLocalStorage" className={`${labelClass} cursor-pointer`}>
                Warn me on startup when using local storage
              </label>
              <p className={descriptionClass}>
                Shows a caution banner each time the app opens while your data is stored locally in this browser.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Chart Defaults */}
      <ChartDefaultsSection waiting={quiet(settingsWait)} />

      {/* Appearance */}
      <section>
        <h3 className={sectionHeaderClass}>Appearance</h3>
        <div className="space-y-5">
          {/* Theme */}
          <div>
            <div className="flex items-center gap-3">
              <label htmlFor="theme" className={labelClass}>
                Theme
              </label>
              <select
                id="theme"
                value={theme}
                onChange={(e) => setTheme(e.target.value as Theme)}
                className={selectClass}
              >
                {THEME_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
            <p className={descriptionClass}>
              Choose between light, dark, or system-default appearance.
            </p>
          </div>
        </div>
      </section>

      {/* Export Attribution */}
      <ExportAttributionSection waiting={quiet(settingsWait)} />

      {/* Export Projects */}
      <ExportProjectsSection waiting={settingsWait == null ? projectsWait : quiet(projectsWait)} />
    </div>
  )
}
