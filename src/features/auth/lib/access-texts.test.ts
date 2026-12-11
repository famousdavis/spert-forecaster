// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// The read-only texts are owner-approved wording (Brief 39 §7 + amendments,
// 2026-10-08): this file pins each one, so a change shows up as a red test
// rather than in front of a user. And it pins which text each access gets.

import { describe, it, expect } from 'vitest'
import type { ProjectAccess } from '@/shared/state/project-access'
import {
  accessBadge,
  accessBanner,
  accessReason,
  deleteReason,
  OWNER_ONLY_DELETE_REASON,
  PROJECT_LEFT_TEXT,
  PROJECT_LEFT_VIEW_TEXT,
  VIEW_ONLY_BADGE,
  VIEW_ONLY_BANNER,
  VIEW_ONLY_LOCK_NOTE,
  VIEW_ONLY_REASON,
} from './access-texts'

describe('the approved texts, word for word (known-bad: a text changed without the owner)', () => {
  it.each([
    ['T1', VIEW_ONLY_BANNER, 'View only — this project is shared with you as a viewer. You can run forecasts, export and copy charts. To change it, ask its owner for edit access.'],
    ['T2', VIEW_ONLY_REASON, 'View only — this project is shared with you as a viewer.'],
    ['T3', OWNER_ONLY_DELETE_REASON, "Only the project's owner can delete it."],
    ['T4', VIEW_ONLY_BADGE, 'View only'],
    ['T5', VIEW_ONLY_LOCK_NOTE, '(View only)'],
    ['T15', PROJECT_LEFT_TEXT('Q3 Launch'), '"Q3 Launch" is no longer in your list, so what you were typing wasn\'t saved. It may have been unshared from you or deleted.'],
    ['T15b', PROJECT_LEFT_VIEW_TEXT('Q3 Launch'), '"Q3 Launch" is no longer in your list. It may have been unshared from you or deleted.'],
  ])('%s', (_id, actual, approved) => {
    expect(actual).toBe(approved)
  })

  it('neither banner names Clone (V7; known-bad: the old "or clone it")', () => {
    expect([VIEW_ONLY_BANNER].some((t) => /clone/i.test(t))).toBe(false)
  })
})

describe('which text each access gets (known-bads: a viewer told nothing; an editor locked out; an owner badged)', () => {
  const ACCESS: ProjectAccess[] = ['owner', 'editor', 'viewer']
  it('the reason, the Delete reason, the banner and the badge', () => {
    expect(ACCESS.map((a) => [accessReason(a), deleteReason(a), accessBanner(a), accessBadge(a)])).toEqual([
      [null, null, null, null],
      [null, OWNER_ONLY_DELETE_REASON, null, null],
      [VIEW_ONLY_REASON, OWNER_ONLY_DELETE_REASON, VIEW_ONLY_BANNER, VIEW_ONLY_BADGE],
    ])
  })
})
