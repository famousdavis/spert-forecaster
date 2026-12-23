// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

const ADVICE = "If you didn't give it the code, press Disconnect."

/**
 * The panel's line after an assistant used the code: with the time, with the date too
 * on a later day, or without either when it was used before this page load. The time
 * and date are in the browser's language, which may put a narrow no-break space
 * (U+202F) before "PM".
 */
export function codeUsedText(used: number | 'unknown', now: Date = new Date()): string {
  if (used === 'unknown') return `An AI assistant has used your code. ${ADVICE}`
  const at = new Date(used)
  const time = at.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  if (at.toDateString() === now.toDateString()) return `An AI assistant used your code at ${time}. ${ADVICE}`
  const day = at.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
  return `An AI assistant used your code on ${day} at ${time}. ${ADVICE}`
}
