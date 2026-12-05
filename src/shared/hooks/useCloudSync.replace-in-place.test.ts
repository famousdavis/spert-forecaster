// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// v0.54.10 (A-01 D1): a name-conflict Replace keeps the original project, end to
// end. The real store, the real sync bus, the real useCloudSync and the real
// driver's write functions run; only the Firestore SDK is mocked, so every
// write that would reach Firestore is recorded here exactly as it would be sent.
//
// The A-01 rules will refuse a project create that carries members, and a client
// update that adds a member key or changes `owner`. Before D1 this Replace was a
// batch that created the winner under the file's id carrying the original's
// owner and members, and deleted the original: refused for any shared project.

import { describe, it, expect, beforeEach, vi } from 'vitest'
import { renderHook, act, waitFor } from '@testing-library/react'

const fs = vi.hoisted(() => ({
  setDoc: [] as { id: string; data: Record<string, unknown>; options?: { mergeFields?: unknown[] } }[],
  deleteDoc: [] as string[],
  batch: [] as { op: 'set' | 'delete'; id: string; data?: Record<string, unknown> }[],
  serverDoc: null as object | null,
}))
const mutableAuth = vi.hoisted(() => ({
  currentUser: { uid: 'user-1' } as import('firebase/auth').User | null,
}))

vi.mock('firebase/firestore', () => {
  const ref = (_db: unknown, _collection: string, id: string) => ({ id })
  return {
    collection: vi.fn(),
    doc: vi.fn(ref),
    getDoc: vi.fn(),
    getDocs: vi.fn(),
    getDocsFromServer: vi.fn(),
    getDocFromServer: vi.fn(async () => ({ exists: () => fs.serverDoc !== null, data: () => fs.serverDoc })),
    setDoc: vi.fn(async (r: { id: string }, data: Record<string, unknown>, options?: { mergeFields?: unknown[] }) => {
      fs.setDoc.push({ id: r.id, data, options })
    }),
    deleteDoc: vi.fn(async (r: { id: string }) => {
      fs.deleteDoc.push(r.id)
    }),
    deleteField: () => ({ __deleteField: true }),
    FieldPath: class {
      constructor(...segments: string[]) {
        return { segments }
      }
    },
    onSnapshot: vi.fn(),
    query: vi.fn(),
    where: vi.fn(),
    // Only the pre-D1 Replace used a batch; it stays mocked so that build records it.
    writeBatch: vi.fn(() => ({
      set: (r: { id: string }, data: Record<string, unknown>) => fs.batch.push({ op: 'set', id: r.id, data }),
      delete: (r: { id: string }) => fs.batch.push({ op: 'delete', id: r.id }),
      commit: async () => {},
    })),
  }
})
vi.mock('@/shared/firebase/config', () => ({ db: { __db: true }, auth: mutableAuth, isFirebaseAvailable: true, functionsInstance: null }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
// The load and the listener are driven by hand; every WRITE function is the real one.
vi.mock('@/shared/firebase/firestore-driver', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/shared/firebase/firestore-driver')>()),
  loadProjects: vi.fn(),
  subscribeToUserProjects: vi.fn(() => () => {}),
  loadSettings: vi.fn(async () => null),
  saveSettings: vi.fn(),
  saveProjectPrefs: vi.fn(),
}))

import { loadProjects } from '@/shared/firebase/firestore-driver'
import { useProjectStore } from '@/shared/state/project-store'
import { detectImportConflicts, type ParsedImportData } from '@/shared/state/import-utils'
import type { FirestoreProjectDoc } from '@/shared/firebase/types'
import type { Sprint } from '@/shared/types'
import { useCloudSync } from './useCloudSync'

const TS = '2026-01-01T00:00:00.000Z'
const user = { uid: 'user-1' } as import('firebase/auth').User
const sprint = (id: string, projectId: string, n: number): Sprint => ({
  id, projectId, sprintNumber: n, sprintStartDate: '2026-01-05', sprintFinishDate: '2026-01-16',
  doneValue: 10, includedInForecast: true, createdAt: TS, updatedAt: TS,
})
// The owner's project, shared with an editor and a viewer.
const ORIGINAL: FirestoreProjectDoc = {
  name: 'Release Plan', unitOfMeasure: 'pts', createdAt: TS, updatedAt: TS, milestones: [], productivityAdjustments: [],
  sprints: [sprint('s-old', 'orig', 1)], owner: 'user-1', members: { ed: 'editor', vi: 'viewer' }, schemaVersion: 1,
}
// A file whose project has the same name and a different id: a NAME conflict.
const FILE: ParsedImportData = {
  exportType: 'spert-forecaster-project-export',
  projects: [{ id: 'file-id', name: 'release plan', unitOfMeasure: 'points', createdAt: TS, updatedAt: TS }],
  sprints: [sprint('s-file-1', 'file-id', 1), sprint('s-file-2', 'file-id', 2)],
}

/** Mount with the cloud holding the shared original, then Replace it from the file. */
async function replaceFromFile() {
  vi.mocked(loadProjects).mockResolvedValue(new Map([['orig', ORIGINAL]]))
  renderHook(() => useCloudSync(user, 'cloud'))
  await waitFor(() => expect(useProjectStore.getState().cloudDataLoaded).toBe(true))
  expect(useProjectStore.getState().projectRoles).toEqual({ orig: 'owner' })
  fs.setDoc.length = 0
  const freshConflicts = detectImportConflicts(FILE, useProjectStore.getState().projects)
  expect(freshConflicts.map((c) => [c.type, c.existingProject.id])).toEqual([['name', 'orig']])
  let ok = false
  act(() => {
    ok = useProjectStore.getState().applySmartImport({
      incoming: FILE,
      decisions: new Map([['file-id', 'replace']]),
      freshConflicts,
      source: 'spert-forecaster-project-export',
    }).ok
  })
  expect(ok).toBe(true)
  await act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve() })
}

/** Every document write that reached the SDK: plain setDoc calls and batch sets. */
const writes = () => [
  ...fs.setDoc.map((w) => ({ id: w.id, keys: Object.keys(w.data), mask: w.options?.mergeFields })),
  ...fs.batch.filter((b) => b.op === 'set').map((b) => ({ id: b.id, keys: Object.keys(b.data ?? {}), mask: undefined })),
]

beforeEach(() => {
  fs.setDoc.length = 0
  fs.deleteDoc.length = 0
  fs.batch.length = 0
  fs.serverDoc = ORIGINAL
  mutableAuth.currentUser = user
  useProjectStore.setState({
    projects: [], sprints: [], projectRoles: {}, cloudDataLoaded: false, cloudLoadRetrying: false, cloudLoadError: null,
    viewingProjectId: null, forecastInputs: {}, burnUpConfigs: {},
  })
})

describe('A-01 D1: a name-conflict Replace of a shared project keeps the original (v0.54.10)', () => {
  it('C-1 the project keeps the original\'s id and its owner role, and its sprints come from the file under that id (known-bad: the winner takes the file id)', async () => {
    await replaceFromFile()
    const state = useProjectStore.getState()
    expect(state.projects.map((p) => [p.id, p.name, p.unitOfMeasure])).toEqual([['orig', 'release plan', 'points']])
    expect(state.sprints.map((s) => [s.id, s.projectId])).toEqual([['s-file-1', 'orig'], ['s-file-2', 'orig']])
    expect(state.projectRoles).toEqual({ orig: 'owner' })
  })

  it('C-2 every write it sends carries neither `members` nor `owner`, in its data or its mask (known-bad: a create carrying the original\'s members)', async () => {
    await replaceFromFile()
    const sent = writes()
    expect(sent.length).toBeGreaterThan(0)
    for (const w of sent) {
      expect(w.keys).not.toContain('members')
      expect(w.keys).not.toContain('owner')
      expect(JSON.stringify(w.mask ?? [])).not.toMatch(/"(members|owner)"/)
    }
  })

  it('C-3 no create and no delete reaches Firestore: one masked update of the original\'s document, nothing else (known-bad: a batch that creates the winner and deletes the original)', async () => {
    await replaceFromFile()
    expect({
      batch: fs.batch.map((b) => [b.op, b.id]),
      deleteDoc: fs.deleteDoc,
      setDoc: fs.setDoc.map((w) => [w.id, Array.isArray(w.options?.mergeFields)]),
    }).toEqual({ batch: [], deleteDoc: [], setDoc: [['orig', true]] })
    // The document's content is the file's, written under the original's id.
    const [only] = fs.setDoc
    expect(only.data).toMatchObject({ name: 'release plan', unitOfMeasure: 'points' })
    expect((only.data.sprints as Sprint[]).map((s) => [s.id, s.projectId])).toEqual([['s-file-1', 'orig'], ['s-file-2', 'orig']])
  })
})
