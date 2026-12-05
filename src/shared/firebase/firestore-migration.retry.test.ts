// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// F1 (v0.54.9): a local-to-cloud upload under the real rules. The driver below answers the way
// the canonical rules do (spert-landing-page firestore.rules, spertforecaster_projects), measured
// on the emulator 2026-12-04: a get of a document that does not exist is REFUSED
// (permission-denied), exactly like a get of another account's document. The older migration tests
// answered an existence check with "no", which no rule ever gives for a new id; under the real
// answer every first upload failed and each retry added a copy of every project (2 → 4 → 6).
//
// `projectExists` is still faked here, the way the rules answer it, so this file also runs against
// the code before v0.54.9 (where it fails).

import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { FirestoreProfileDoc, FirestoreProjectDoc } from './types'
import type { Sprint } from '@/shared/types'

const ME = 'u1'
type Stored = { owner: string; members: Record<string, string>; name: string; sprintIds: string[] }
const cloud = new Map<string, Stored>()
const calls: { fn: 'create' | 'update'; id: string; data: FirestoreProjectDoc }[] = []
const failure = (code: string) => Object.assign(new Error(code), { code })
let prefsFailuresLeft = 0
let readFailure: string | null = null

const canRead = (d: Stored | undefined) => !!d && (d.owner === ME || ME in d.members)
const stored = (data: FirestoreProjectDoc): Stored => ({
  owner: data.owner,
  members: data.members,
  name: data.name,
  sprintIds: data.sprints.map((s) => s.id),
})

vi.mock('./firestore-driver', () => ({
  // Before v0.54.9 only.
  projectExists: async (id: string) => {
    if (readFailure) throw failure(readFailure)
    if (!canRead(cloud.get(id))) throw failure('permission-denied')
    return true
  },
  readProjectFromServer: async (id: string) => {
    if (readFailure) throw failure(readFailure)
    const d = cloud.get(id)
    if (!canRead(d)) throw failure('permission-denied')
    return { ...d, sprints: [] }
  },
  // A full setDoc: a create needs owner == me; onto an existing document it is an update, and
  // only the owner may send one that carries owner and members.
  saveProjectImmediate: async (id: string, data: FirestoreProjectDoc) => {
    const d = cloud.get(id)
    if (d ? d.owner !== ME : data.owner !== ME) throw failure('permission-denied')
    calls.push({ fn: 'create', id, data })
    cloud.set(id, stored(data))
  },
  // The masked write: never owner or members, so it cannot create a document.
  saveProjectUpdateImmediate: async (id: string, data: FirestoreProjectDoc) => {
    const d = cloud.get(id)
    if (!d || (d.owner !== ME && d.members[ME] !== 'editor')) throw failure('permission-denied')
    calls.push({ fn: 'update', id, data })
    cloud.set(id, { ...d, name: data.name, sprintIds: data.sprints.map((s) => s.id) })
  },
  saveSettingsImmediate: async () => {},
  uploadProjectPrefs: async () => {
    if (prefsFailuresLeft > 0) {
      prefsFailuresLeft--
      throw failure('unavailable')
    }
  },
}))
vi.mock('./profileWrites', () => ({ upsertProfile: async () => {} }))
vi.mock('@/shared/state/storage', () => ({
  getWorkspaceId: () => 'ws',
  appendChangeLogEntry: (log: unknown[]) => log ?? [],
}))

const project = (id: string, name: string) => ({
  id,
  name,
  unitOfMeasure: 'points',
  sprintCadenceWeeks: 2,
  firstSprintStartDate: '2026-01-05',
  productivityAdjustments: [],
  milestones: [],
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
})
const sprint = (id: string, projectId: string): Sprint => ({
  id,
  projectId,
  sprintNumber: 1,
  sprintStartDate: '2026-01-05',
  sprintFinishDate: '2026-01-16',
  doneValue: 10,
  includedInForecast: true,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
})
const projectState = {
  projects: [project('p1', 'Alpha'), project('p2', 'Beta')],
  sprints: [sprint('s1', 'p1'), sprint('s2', 'p2')],
  _originRef: 'o',
  _changeLog: [],
}
vi.mock('@/shared/state/project-store', () => ({ useProjectStore: { getState: () => projectState } }))
vi.mock('@/shared/state/settings-store', () => ({
  useSettingsStore: { getState: () => ({ trialCount: 10000, projectPrefs: {} }) },
}))

import { migrateLocalToCloud } from './firestore-migration'

const PROFILE: FirestoreProfileDoc = { displayName: 'U', email: 'u@example.com', photoURL: null, lastSignIn: '' }
const MAP_KEY = 'spert-migration-ids'
const mine = () => [...cloud.entries()].filter(([, d]) => d.owner === ME)
const theirs = (name: string): Stored => ({ owner: 'u2', members: {}, name, sprintIds: [] })

describe('F1: a local-to-cloud upload under the real rules', () => {
  beforeEach(() => {
    cloud.clear()
    calls.length = 0
    prefsFailuresLeft = 0
    readFailure = null
    localStorage.clear()
  })

  it('a first upload of never-uploaded projects succeeds, under their own ids', async () => {
    const result = await migrateLocalToCloud(ME, PROFILE)
    expect(result.errors).toEqual([])
    expect(result.projectsUploaded).toBe(2)
    expect([...cloud.keys()].sort()).toEqual(['p1', 'p2'])
    expect(cloud.get('p1')!.sprintIds).toEqual(['s1'])
  })

  it('a second click after a partial failure creates no duplicate', async () => {
    prefsFailuresLeft = 1
    const first = await migrateLocalToCloud(ME, PROFILE)
    expect(first.errors.length).toBeGreaterThan(0)
    const afterFirst = cloud.size

    const second = await migrateLocalToCloud(ME, PROFILE)
    expect(second.errors).toEqual([])
    expect(cloud.size).toBe(afterFirst)
    expect(cloud.size).toBe(2)
  })

  it('three clicks leave N documents, not 3N', async () => {
    prefsFailuresLeft = 2
    for (let i = 0; i < 3; i++) await migrateLocalToCloud(ME, PROFILE)
    expect(cloud.size).toBe(2)
    expect([...cloud.keys()].sort()).toEqual(['p1', 'p2'])
  })

  it('another account already holds an id (a shared class file): a new id, reported as a notice, not an error', async () => {
    cloud.set('p1', theirs('Their Alpha'))
    const result = await migrateLocalToCloud(ME, PROFILE)
    expect(result.errors).toEqual([])
    expect(result.reassigned).toEqual(['Alpha'])
    expect(cloud.get('p1')).toEqual(theirs('Their Alpha'))
    const [newId, doc] = mine().find(([, d]) => d.name === 'Alpha')!
    expect(newId).not.toBe('p1')
    expect(doc.sprintIds).toEqual(['s1'])
    expect(cloud.has('p2')).toBe(true)
  })

  it('…and a retry after a partial failure reuses the recorded id, also after a reload; a full success forgets it', async () => {
    cloud.set('p1', theirs('Their Alpha'))
    prefsFailuresLeft = 1
    await migrateLocalToCloud(ME, PROFILE)
    const [newId] = mine().find(([, d]) => d.name === 'Alpha')!
    // The id is kept in localStorage, so nothing in memory carries it to the next click.
    expect(JSON.parse(localStorage.getItem(MAP_KEY)!)).toEqual({ [ME]: { p1: newId } })

    const second = await migrateLocalToCloud(ME, PROFILE)
    expect(second.errors).toEqual([])
    expect(second.reassigned).toEqual(['Alpha'])
    expect(mine().map(([id]) => id).sort()).toEqual([newId, 'p2'].sort())
    expect(calls.filter((c) => c.id === newId).map((c) => c.fn)).toEqual(['create', 'update'])
    expect(localStorage.getItem(MAP_KEY)).toBeNull()
  })

  it('a project already in this account\'s cloud is updated in place by the masked write, not copied', async () => {
    cloud.set('p1', { owner: ME, members: { u3: 'viewer' }, name: 'Old Alpha', sprintIds: [] })
    const result = await migrateLocalToCloud(ME, PROFILE)
    expect(result.errors).toEqual([])
    expect(result.reassigned).toEqual([])
    expect(calls.filter((c) => c.id === 'p1').map((c) => c.fn)).toEqual(['update'])
    expect(cloud.get('p1')).toEqual({ owner: ME, members: { u3: 'viewer' }, name: 'Alpha', sprintIds: ['s1'] })
    expect(cloud.size).toBe(2)
  })

  it('A-01: every create carries owner = this account and members {}', async () => {
    cloud.set('p1', theirs('Their Alpha'))
    await migrateLocalToCloud(ME, PROFILE)
    const creates = calls.filter((c) => c.fn === 'create')
    expect(creates).toHaveLength(2)
    for (const c of creates) {
      expect(c.data.owner).toBe(ME)
      expect(c.data.members).toEqual({})
    }
  })

  it('a read that fails for another reason (offline) writes nothing, and is an error', async () => {
    readFailure = 'unavailable'
    const result = await migrateLocalToCloud(ME, PROFILE)
    expect(cloud.size).toBe(0)
    expect(result.projectsUploaded).toBe(0)
    expect(result.errors.filter((e) => e.startsWith('Failed to upload project'))).toHaveLength(2)
  })
})
