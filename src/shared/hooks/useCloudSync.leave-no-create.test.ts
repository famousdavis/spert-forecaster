// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// Leave project (A-01) flushes only the debounced save: no create timer, and no save chained
// behind a create, can be pending for a project shared with the user. useCloudSync makes those
// only for a project with no docMetaRef entry (Branch A: `existingDoc === undefined`), and every
// document in a cloud view, a member's included, gets its entry from processProjectDocs. The
// project tabs sit behind the loading panel until the first view has been applied.

import { describe, it, expect } from 'vitest'
import { processProjectDocs } from './useCloudSync'
import type { FirestoreProjectDoc } from '@/shared/firebase/types'

const memberDoc = (role: string) =>
  ({ name: 'Shared', unitOfMeasure: 'pts', owner: 'A', members: { B: role }, sprints: [], createdAt: 'x', updatedAt: 'x' }) as unknown as FirestoreProjectDoc

describe('a project shared with the user is never on the create path', () => {
  it.each(['editor', 'viewer'])('a %s\'s project gets its docMetaRef entry from the view that brings it', (role) => {
    const docMetaRef = { current: new Map<string, FirestoreProjectDoc>() }
    const { roles } = processProjectDocs([['p', memberDoc(role)]], docMetaRef, 'B')
    expect(roles).toEqual({ p: role })
    expect(docMetaRef.current.has('p')).toBe(true)
  })
})
