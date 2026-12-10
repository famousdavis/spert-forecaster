// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

'use client'

import { useSettingsStore } from '@/shared/state/settings-store'
import { useAccountHeldEditable } from '@/features/account/lib/accountHeld'
import { descriptionClass, labelClass, sectionHeaderClass, selectClass } from './settingsStyles'

/**
 * Export Attribution (moved out of SettingsTab.tsx, ACCT26). Signed out, this browser's; signed in, the account's
 * (contract §3.1), read-only until the account's settings have been read (BUILD-SPEC §7).
 */
export function ExportAttributionSection() {
  const exportName = useSettingsStore((s) => s.exportName)
  const exportId = useSettingsStore((s) => s.exportId)
  const setExportName = useSettingsStore((s) => s.setExportName)
  const setExportId = useSettingsStore((s) => s.setExportId)
  const locked = !useAccountHeldEditable()
  return (
    <section>
      <h3 className={sectionHeaderClass}>Export Attribution</h3>
      <p className={`${descriptionClass} mb-4`}>
        Identify yourself on exported files. These fields are included in JSON exports for traceability.
      </p>
      <div className="space-y-4">
        <div>
          <label htmlFor="exportName" className={`${labelClass} block mb-1`}>
            Name
          </label>
          <input
            id="exportName"
            type="text"
            value={exportName}
            disabled={locked}
            onChange={(e) => setExportName(e.target.value)}
            placeholder="e.g., Jane Smith"
            autoComplete="name"
            maxLength={100}
            className={`${selectClass} w-full max-w-[400px]`}
          />
        </div>
        <div>
          <label htmlFor="exportId" className={`${labelClass} block mb-1`}>
            Identifier
          </label>
          <input
            id="exportId"
            type="text"
            value={exportId}
            disabled={locked}
            onChange={(e) => setExportId(e.target.value)}
            placeholder="e.g., student ID, email, or team name"
            maxLength={100}
            className={`${selectClass} w-full max-w-[400px]`}
          />
        </div>
      </div>
    </section>
  )
}
