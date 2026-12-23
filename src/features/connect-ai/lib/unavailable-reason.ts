// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

interface ProjectsForConnectAi {
  /** Projects that are not archived: Connect AI shares the viewed one. */
  unarchived: number
  /** All projects, archived ones included. */
  total: number
  /** The project list is not known yet: the session is being restored, or the account's first load is not in. */
  waiting: boolean
}

/**
 * Why Connect AI has nothing to connect to, or null when it has. The words are the
 * control's hover text and its description for screen readers.
 */
export function connectAiUnavailableReason({ unarchived, total, waiting }: ProjectsForConnectAi): string | null {
  if (unarchived > 0) return null
  if (waiting) return "Your projects haven't loaded yet"
  return total > 0
    ? 'Create or unarchive a project to connect an AI assistant'
    : 'Create a project to connect an AI assistant'
}
