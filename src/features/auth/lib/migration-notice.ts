// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { listNames } from './claim-wording'

/**
 * What an upload to the cloud says about the projects it saved under a new id (v0.54.9, F1),
 * or `null` when there were none. Shown in Settings and in the Cloud Storage window, wherever
 * the upload was started. A notice, not an error: the upload succeeded.
 *
 * Owner-approved wording (2026-12-05). Change it only with the owner.
 *
 * Another account holding the same id is most often a classmate or colleague who imported the
 * same file: an import keeps the file's ids.
 */
export function reassignedNotice(names: readonly string[]): string | null {
  if (names.length === 0) return null
  const quoted = listNames(names.map((n) => `“${n}”`))
  return names.length === 1
    ? `${quoted} was saved to your cloud as a separate project, because another account already has a project with the same ID (usually one imported from the same file). Nothing in that account changed.`
    : `${quoted} were saved to your cloud as separate projects, because other accounts already have projects with the same IDs (usually ones imported from the same file). Nothing in those accounts changed.`
}
