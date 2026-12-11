// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

'use client'

import { useState, useEffect, useRef, type ReactNode } from 'react'
import { useSettingsStore } from '@/shared/state/settings-store'
import { CHART_FONT_SIZE_LABELS, type ChartFontSize, DISTRIBUTION_TYPES, DISTRIBUTION_LABELS, type DistributionType } from '@/shared/types/burn-up'
import { MIN_PERCENTILE, MAX_PERCENTILE, SELECTABLE_PERCENTILES } from '@/features/forecast/constants'
import { cn } from '@/lib/utils'
import { useAccountHeldEditable } from '@/features/account/lib/accountHeld'

import { descriptionClass, inputClass, labelClass, sectionHeaderClass, selectClass } from './settingsStyles'

const FONT_SIZE_OPTIONS: { value: ChartFontSize; label: string }[] = [
  { value: 'small', label: CHART_FONT_SIZE_LABELS.small },
  { value: 'medium', label: CHART_FONT_SIZE_LABELS.medium },
  { value: 'large', label: CHART_FONT_SIZE_LABELS.large },
]

// One-line description per distribution for the "Statistical methods to show" section.
// Lognormal is the v0.32.0 default; T-Normal is an opt-in classical alternative.
const DISTRIBUTION_DESCRIPTIONS: Record<DistributionType, string> = {
  lognormal:
    'Lognormal — right-skewed curve always above zero, with a long upper tail; the recommended default because it matches the empirical right-skew of sprint velocity and remains well-calibrated even when sprint-to-sprint variation is large.',
  truncatedNormal:
    'Truncated normal — symmetric bell curve restricted to non-negative velocities; classical PERT-style shape. A reasonable alternative when sprint variability is low and approximately symmetric — at high variability the lower-bound truncation biases the mean upward and makes forecasts artificially optimistic.',
  gamma:
    'Gamma — right-skewed like Lognormal but with a thinner upper tail; useful when faster sprints happen but extreme breakouts are unlikely.',
  bootstrap:
    'Bootstrap — resamples directly from your actual sprint history; the most data-driven option, assuming only that future sprints will look like past ones, but needs 5+ recorded sprints.',
  triangular:
    'Triangular — a simple peaked shape with hard limits at ±3 standard deviations from the mean; useful when you want a transparent, bounded forecast without long tails.',
  uniform:
    'Uniform — every velocity in the range equally likely; the most conservative shape, useful when you have little basis to prefer any one value.',
}

/**
 * Chart Defaults (moved out of SettingsTab.tsx, FX20). Account-held: signed in, read-only until the account's settings
 * have been read (BUILD-SPEC §7). `waiting`: signed out while this browser's settings are held, the waiting body in
 * place of the fields (FX17).
 */
export function ChartDefaultsSection({ waiting = null }: { waiting?: ReactNode } = {}) {
  const {
    defaultChartFontSize,
    setDefaultChartFontSize,
    defaultCustomPercentile,
    setDefaultCustomPercentile,
    defaultCustomPercentile2,
    setDefaultCustomPercentile2,
    defaultResultsPercentiles,
    setDefaultResultsPercentiles,
    distributionsEnabled,
    setDistributionsEnabled,
  } = useSettingsStore()
  const locked = !useAccountHeldEditable()

  // A3 — buffer the two custom-percentile inputs locally and commit on blur.
  // The store setter clamps via Math.max(1, Math.min(99, Math.round(value))),
  // which made typing "07" over "85" snap to "1" mid-keystroke (the first
  // digit '0' clamped to 1 before the second arrived). Buffering in local
  // useState lets the user finish typing before clamping happens.
  //
  // Focus refs prevent incoming cloud restores from overwriting the in-progress
  // draft: the sync useEffects below run on every store change, but skip when
  // the input owns the user's attention.
  const [percentile1Draft, setPercentile1Draft] = useState(String(defaultCustomPercentile))
  const [percentile2Draft, setPercentile2Draft] = useState(String(defaultCustomPercentile2))
  const isFocused1Ref = useRef(false)
  const isFocused2Ref = useRef(false)
  // Synchronizing the local draft with an external source (the Zustand store,
  // which can update via cloud restore or external setter) — the documented
  // exception to the derived-state-in-effect guidance. The focus guard avoids
  // overwriting user input mid-keystroke.
  useEffect(() => {
    if (!isFocused1Ref.current) setPercentile1Draft(String(defaultCustomPercentile))
  }, [defaultCustomPercentile])
  useEffect(() => {
    if (!isFocused2Ref.current) setPercentile2Draft(String(defaultCustomPercentile2))
  }, [defaultCustomPercentile2])

  const handleToggleResultsPercentile = (p: number) => {
    const isSelected = defaultResultsPercentiles.includes(p)
    if (isSelected) {
      // Don't allow deselecting the last one
      if (defaultResultsPercentiles.length <= 1) return
      setDefaultResultsPercentiles(defaultResultsPercentiles.filter((v) => v !== p))
    } else {
      setDefaultResultsPercentiles([...defaultResultsPercentiles, p])
    }
  }

  const handleToggleDistribution = (d: DistributionType) => {
    const isSelected = distributionsEnabled.includes(d)
    if (isSelected) {
      // Validation: must keep at least one enabled
      if (distributionsEnabled.length <= 1) return
      setDistributionsEnabled(distributionsEnabled.filter((v) => v !== d))
    } else {
      // Preserve canonical order (DISTRIBUTION_TYPES) when adding
      const next = DISTRIBUTION_TYPES.filter(
        (t) => t === d || distributionsEnabled.includes(t)
      )
      setDistributionsEnabled([...next])
    }
  }

  return (
    <section>
      <h3 className={sectionHeaderClass}>Chart Defaults</h3>
      {waiting ?? <div className="space-y-5">
        {/* Default chart font size */}
        <div>
          <div className="flex items-center gap-3">
            <label htmlFor="defaultFontSize" className={labelClass}>
              Chart font size
            </label>
            <select
              id="defaultFontSize"
              value={defaultChartFontSize}
              disabled={locked}
              onChange={(e) => setDefaultChartFontSize(e.target.value as ChartFontSize)}
              className={selectClass}
            >
              {FONT_SIZE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          <p className={descriptionClass}>
            Default font size for new chart sessions. Individual charts can still be overridden.
          </p>
        </div>

        {/* Default results table percentiles */}
        <div>
          <span className={labelClass}>
            Default results table percentiles
          </span>
          <p className={descriptionClass}>
            Which confidence percentiles to show in the Forecast Results table for new sessions.
          </p>
          <div className="flex flex-wrap gap-1.5 mt-2">
            {SELECTABLE_PERCENTILES.map((p) => {
              const isSelected = defaultResultsPercentiles.includes(p)
              return (
                <button
                  key={p}
                  type="button"
                  disabled={locked}
                  onClick={() => handleToggleResultsPercentile(p)}
                  className={cn(
                    'px-3 py-1 text-xs font-medium rounded-full border cursor-pointer transition-colors duration-150',
                    isSelected
                      ? 'bg-spert-blue text-white border-spert-blue'
                      : 'bg-transparent text-muted-foreground border-spert-border dark:border-gray-600 hover:border-spert-blue hover:text-spert-blue'
                  )}
                >
                  P{p}
                </button>
              )
            })}
          </div>
        </div>

        {/* Default custom percentile 1 */}
        <div>
          <div className="flex items-center gap-3">
            <label htmlFor="defaultPercentile" className={labelClass}>
              Default custom percentile 1
            </label>
            <input
              id="defaultPercentile"
              type="number"
              min={MIN_PERCENTILE}
              max={MAX_PERCENTILE}
              value={percentile1Draft}
              disabled={locked}
              onChange={(e) => setPercentile1Draft(e.target.value)}
              onFocus={() => { isFocused1Ref.current = true }}
              onBlur={() => {
                isFocused1Ref.current = false
                const val = parseInt(percentile1Draft, 10)
                if (!isNaN(val)) {
                  setDefaultCustomPercentile(val)
                } else {
                  setPercentile1Draft(String(defaultCustomPercentile))
                }
              }}
              className={inputClass}
            />
          </div>
          <p className={descriptionClass}>
            Initial percentile for the first custom percentile slider ({MIN_PERCENTILE}&ndash;{MAX_PERCENTILE}).
          </p>
        </div>

        {/* Default custom percentile 2 */}
        <div>
          <div className="flex items-center gap-3">
            <label htmlFor="defaultPercentile2" className={labelClass}>
              Default custom percentile 2
            </label>
            <input
              id="defaultPercentile2"
              type="number"
              min={MIN_PERCENTILE}
              max={MAX_PERCENTILE}
              value={percentile2Draft}
              disabled={locked}
              onChange={(e) => setPercentile2Draft(e.target.value)}
              onFocus={() => { isFocused2Ref.current = true }}
              onBlur={() => {
                isFocused2Ref.current = false
                const val = parseInt(percentile2Draft, 10)
                if (!isNaN(val)) {
                  setDefaultCustomPercentile2(val)
                } else {
                  setPercentile2Draft(String(defaultCustomPercentile2))
                }
              }}
              className={inputClass}
            />
          </div>
          <p className={descriptionClass}>
            Initial percentile for the second custom percentile slider ({MIN_PERCENTILE}&ndash;{MAX_PERCENTILE}).
          </p>
        </div>

        {/* Statistical methods to show */}
        <div>
          <span className={labelClass}>
            Statistical methods to show
          </span>
          <p className={descriptionClass}>
            Which simulation methods to include in the forecast. At least one must remain enabled.
          </p>
          <div className="mt-3 space-y-2">
            {DISTRIBUTION_TYPES.map((d) => {
              const isChecked = distributionsEnabled.includes(d)
              const isLastChecked = isChecked && distributionsEnabled.length === 1
              const checkboxId = `distribution-${d}`
              return (
                <div key={d} className="flex items-start gap-3">
                  <input
                    type="checkbox"
                    id={checkboxId}
                    checked={isChecked}
                    disabled={isLastChecked || locked}
                    onChange={() => handleToggleDistribution(d)}
                    className="mt-1 rounded border-gray-300 dark:border-gray-500 cursor-pointer disabled:cursor-not-allowed"
                  />
                  <div>
                    <label
                      htmlFor={checkboxId}
                      className={cn(
                        `${labelClass} cursor-pointer`,
                        isLastChecked && 'cursor-not-allowed opacity-80'
                      )}
                    >
                      {DISTRIBUTION_LABELS[d]}
                    </label>
                    <p className={descriptionClass}>
                      {DISTRIBUTION_DESCRIPTIONS[d]}
                    </p>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      </div>}
    </section>
  )
}
