// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// Leave project's write (A-01): a transaction that reads the document fresh, refuses the owner
// FIELD and a uid that is not a key of `members`, and then updates exactly
// `{members.<uid>: deleteField()}`, nothing else. Every failure comes back as one of the suite's
// reasons, never thrown.

import { describe, it, expect, beforeEach, vi } from 'vitest'

const DELETE = vi.hoisted(() => ({ __sentinel: 'deleteField' }))
const fake = vi.hoisted(() => ({
  stored: null as Record<string, unknown> | null,
  commitError: null as unknown,
  updates: [] as { ref: unknown; data: Record<string, unknown> }[],
  setCalls: 0,
  deleteCalls: 0,
}))

vi.mock('firebase/firestore', async () => {
  const actual = await vi.importActual<typeof import('firebase/firestore')>('firebase/firestore')
  return {
    ...actual,
    doc: (_db: unknown, col: string, id: string) => ({ path: `${col}/${id}` }),
    deleteField: () => DELETE,
    runTransaction: async (_db: unknown, fn: (tx: unknown) => Promise<void>) => {
      const tx = {
        get: async () => ({ exists: () => fake.stored !== null, data: () => fake.stored }),
        update: (ref: unknown, data: Record<string, unknown>) => {
          fake.updates.push({ ref, data })
          return tx
        },
        set: () => {
          fake.setCalls++
          return tx
        },
        delete: () => {
          fake.deleteCalls++
          return tx
        },
      }
      await fn(tx)
      if (fake.commitError) throw fake.commitError
    },
  }
})
vi.mock('./config', () => ({ db: {} as unknown }))

import { leaveProject, LEAVE_REASON_TEXT } from './firestore-sharing'

beforeEach(() => {
  fake.stored = null
  fake.commitError = null
  fake.updates = []
  fake.setCalls = 0
  fake.deleteCalls = 0
})

describe('leaveProject: the write', () => {
  it.each(['editor', 'viewer'])('a %s writes exactly {members.B: deleteField()} to the project, in one update', async (role) => {
    fake.stored = { owner: 'A', name: 'P', members: { B: role, C: 'viewer' } }
    expect(await leaveProject('B', 'p1')).toEqual({ success: true })
    expect(fake.updates).toEqual([{ ref: { path: 'spertforecaster_projects/p1' }, data: { 'members.B': DELETE } }])
    expect(Object.keys(fake.updates[0]!.data)).toEqual(['members.B'])
    expect([fake.setCalls, fake.deleteCalls]).toEqual([0, 0])
  })

  it('reads the OWNER FIELD, never a role in members: B listed as "owner" under A\'s project may leave it', async () => {
    fake.stored = { owner: 'A', members: { B: 'owner' } }
    expect(await leaveProject('B', 'p1')).toEqual({ success: true })
    expect(fake.updates).toHaveLength(1)
  })
})

describe('leaveProject: its own refusals write nothing', () => {
  it('the owner field: "you are its owner", even when members also lists them', async () => {
    for (const members of [{}, { B: 'editor' }]) {
      fake.stored = { owner: 'B', members }
      expect(await leaveProject('B', 'p1')).toEqual({ success: false, reason: 'owner' })
    }
    expect(fake.updates).toEqual([])
  })

  it('not a key of members (absent, or members not a map, or no document): "you are no longer a member of it"', async () => {
    for (const stored of [{ owner: 'A', members: { C: 'editor' } }, { owner: 'A', members: ['B'] }, { owner: 'A' }, null]) {
      fake.stored = stored
      expect(await leaveProject('B', 'p1')).toEqual({ success: false, reason: 'not-a-member' })
    }
    expect(fake.updates).toEqual([])
  })
})

describe('leaveProject: the server\'s refusals come back as reasons', () => {
  it.each([
    ['permission-denied', 'permission-denied'],
    ['unavailable', 'unavailable'],
    ['aborted', 'other'],
    [undefined, 'other'],
  ])('code %s → %s', async (code, reason) => {
    fake.stored = { owner: 'A', members: { B: 'editor' } }
    fake.commitError = Object.assign(new Error('x'), code === undefined ? {} : { code })
    expect(await leaveProject('B', 'p1')).toEqual({ success: false, reason })
  })

  it('the suite\'s one reason table, word for word', () => {
    expect(LEAVE_REASON_TEXT).toEqual({
      'not-a-member': 'you are no longer a member of it',
      owner: 'you are its owner',
      'permission-denied': 'the server refused it',
      unavailable: 'the server could not be reached',
      other: 'something went wrong',
    })
  })
})
