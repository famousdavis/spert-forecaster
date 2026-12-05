// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { FirestoreProfileDoc } from './types'
import type { Sprint } from '@/shared/types'

// --- Mock dependencies ---

const mockSaveProjectImmediate = vi.fn()
const mockSaveSettingsImmediate = vi.fn()
const mockUpsertProfile = vi.fn()
// v0.54.9 (F1): the upload reads each target from the server and writes in place or creates. The
// rules refuse a read of an id this account does not hold, so a refusal is the default answer
// here: the old default (an existence check answering "no") is one no rule ever gives.
const mockReadProjectFromServer = vi.fn()
const mockSaveProjectUpdateImmediate = vi.fn()
const denied = () => Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' })
const othersDoc = { owner: 'someone-else', members: {} }
// v0.50.0: the upload's tile colour and archive write (firestore-migration.prefs.test.ts tests it).
const mockUploadProjectPrefs = vi.fn()

vi.mock('./firestore-driver', () => ({
  saveProjectImmediate: (...args: unknown[]) => mockSaveProjectImmediate(...args),
  saveSettingsImmediate: (...args: unknown[]) => mockSaveSettingsImmediate(...args),
  readProjectFromServer: (...args: unknown[]) => mockReadProjectFromServer(...args),
  saveProjectUpdateImmediate: (...args: unknown[]) => mockSaveProjectUpdateImmediate(...args),
  uploadProjectPrefs: (...args: unknown[]) => mockUploadProjectPrefs(...args),
}))

vi.mock('./profileWrites', () => ({
  upsertProfile: (...args: unknown[]) => mockUpsertProfile(...args),
}))

const mockProjectToFirestoreDoc = vi.fn().mockReturnValue({ name: 'mock-doc' })
const mockSettingsToFirestoreDoc = vi.fn().mockReturnValue({ trialCount: 10000 })

vi.mock('./firestore-converters', () => ({
  projectToFirestoreDoc: (...args: unknown[]) => mockProjectToFirestoreDoc(...args),
  settingsToFirestoreDoc: (...args: unknown[]) => mockSettingsToFirestoreDoc(...args),
}))

vi.mock('@/shared/state/storage', () => ({
  getWorkspaceId: () => 'ws-123',
  appendChangeLogEntry: (_log: unknown[], entry: unknown) => [
    ...(_log as unknown[] || []),
    { ...entry as Record<string, unknown>, ts: 1234567890 },
  ],
}))

// Mock Zustand stores
const mockProjectState = {
  projects: [
    {
      id: 'p1',
      name: 'Project Alpha',
      unitOfMeasure: 'story points',
      sprintCadenceWeeks: 2,
      projectStartDate: '2024-01-01',
      firstSprintStartDate: '2024-01-15',
      productivityAdjustments: [],
      milestones: [],
      createdAt: '2024-01-01T00:00:00Z',
      updatedAt: '2024-01-01T00:00:00Z',
    },
    {
      id: 'p2',
      name: 'Project Beta',
      unitOfMeasure: 'items',
      sprintCadenceWeeks: 1,
      projectStartDate: '2024-02-01',
      firstSprintStartDate: '2024-02-05',
      productivityAdjustments: [],
      milestones: [],
      createdAt: '2024-02-01T00:00:00Z',
      updatedAt: '2024-02-01T00:00:00Z',
    },
  ],
  sprints: [] as Sprint[],
  _originRef: 'origin-abc',
  _changeLog: [],
}

const mockSettingsState = {
  trialCount: 10000,
  autoRecalculate: true,
}

vi.mock('@/shared/state/project-store', () => ({
  useProjectStore: {
    getState: () => mockProjectState,
  },
}))

vi.mock('@/shared/state/settings-store', () => ({
  useSettingsStore: {
    getState: () => mockSettingsState,
  },
}))

// Import AFTER mocks are set up
import { migrateLocalToCloud } from './firestore-migration'

const testProfile: FirestoreProfileDoc = {
  displayName: 'Test User',
  email: 'test@example.com',
  photoURL: null,
  lastSignIn: '2024-06-01T00:00:00Z',
}

describe('migrateLocalToCloud', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    mockReadProjectFromServer.mockRejectedValue(denied())
    mockSaveProjectUpdateImmediate.mockResolvedValue(undefined)
    mockSaveProjectImmediate.mockResolvedValue(undefined)
    mockSaveSettingsImmediate.mockResolvedValue(undefined)
    mockUploadProjectPrefs.mockResolvedValue(undefined)
    mockUpsertProfile.mockResolvedValue(undefined)
  })

  it('uploads all projects and settings successfully', async () => {
    const result = await migrateLocalToCloud('uid-1', testProfile)

    expect(result.projectsUploaded).toBe(2)
    expect(result.projectsSkipped).toBe(0)
    expect(result.settingsUploaded).toBe(true)
    expect(result.errors).toHaveLength(0)

    expect(mockUpsertProfile).toHaveBeenCalledWith('uid-1', testProfile)
    expect(mockSaveProjectImmediate).toHaveBeenCalledTimes(2)
    expect(mockSaveSettingsImmediate).toHaveBeenCalledTimes(1)
  })

  it('passes correct args to projectToFirestoreDoc', async () => {
    await migrateLocalToCloud('uid-1', testProfile)

    // First project
    const firstCall = mockProjectToFirestoreDoc.mock.calls[0]
    expect(firstCall[0].id).toBe('p1')
    expect(firstCall[2]).toBe('uid-1') // uid
    expect(firstCall[3]).toBeUndefined() // no existing doc
    expect(firstCall[4]).toBe('origin-abc') // originRef
    // migrationLog should have the append entry
    expect(firstCall[5]).toEqual(
      expect.arrayContaining([expect.objectContaining({ op: 'import', source: 'cloud-migration' })])
    )
  })

  it('another account holding an id gives the project a new one, reported as a notice, not an error', async () => {
    mockReadProjectFromServer.mockImplementation((id: string) =>
      id === 'p1' ? Promise.resolve(othersDoc) : Promise.reject(denied()) // p1 is someone else's, p2 is new
    )

    const result = await migrateLocalToCloud('uid-1', testProfile)

    expect(result.projectsUploaded).toBe(2)
    expect(result.errors).toEqual([])
    expect(result.reassigned).toEqual(['Project Alpha'])

    // p1 should have been saved with a new UUID, p2 with original ID
    const firstSaveId = mockSaveProjectImmediate.mock.calls[0][0]
    const secondSaveId = mockSaveProjectImmediate.mock.calls[1][0]
    expect(firstSaveId).not.toBe('p1') // collision → new UUID
    expect(secondSaveId).toBe('p2') // no collision → keep ID
  })

  it('a refused read is not a collision: each project is created under its own id', async () => {
    const result = await migrateLocalToCloud('uid-1', testProfile)

    expect(result.projectsUploaded).toBe(2)
    expect(result.errors).toEqual([])
    expect(result.reassigned).toEqual([])
    expect(mockSaveProjectImmediate.mock.calls.map(([id]) => id)).toEqual(['p1', 'p2'])
  })

  it('accumulates errors without stopping migration', async () => {
    mockSaveProjectImmediate
      .mockResolvedValueOnce(undefined) // p1 succeeds
      .mockRejectedValueOnce(new Error('write failed')) // p2 fails
    mockSaveSettingsImmediate.mockRejectedValue(new Error('settings write failed'))

    const result = await migrateLocalToCloud('uid-1', testProfile)

    expect(result.projectsUploaded).toBe(1) // p1 succeeded
    expect(result.settingsUploaded).toBe(false)
    expect(result.errors).toHaveLength(2)
    expect(result.errors[0]).toContain('Failed to upload project "Project Beta"')
    expect(result.errors[1]).toContain('Settings upload failed')
  })

  it('falls back to workspaceId when _originRef is missing', async () => {
    const originalOriginRef = mockProjectState._originRef
    mockProjectState._originRef = ''

    await migrateLocalToCloud('uid-1', testProfile)

    // Should use getWorkspaceId() fallback
    const firstCall = mockProjectToFirestoreDoc.mock.calls[0]
    expect(firstCall[4]).toBe('ws-123')

    mockProjectState._originRef = originalOriginRef
  })

  it('handles empty project list gracefully', async () => {
    const originalProjects = mockProjectState.projects
    mockProjectState.projects = []

    const result = await migrateLocalToCloud('uid-1', testProfile)

    expect(result.projectsUploaded).toBe(0)
    expect(result.projectsSkipped).toBe(0)
    expect(result.settingsUploaded).toBe(true)
    expect(result.errors).toHaveLength(0)
    expect(mockSaveProjectImmediate).not.toHaveBeenCalled()

    mockProjectState.projects = originalProjects
  })

  // --- Sprint remapping on ID reassignment (regression) ---
  //
  // ⚠️ THESE CASES MUST RUN THE REAL CONVERTER. The suite-level
  // vi.mock('./firestore-converters') above means `projectToFirestoreDoc`'s
  // `sprints.filter((s) => s.projectId === project.id)` NEVER EXECUTES here, so a
  // test written against the mock passes vacuously no matter what migration
  // hands it. Adding sprints to the `mockProjectState` fixture at the top of this
  // file would not have caught the defect either — the filter is the thing under
  // test, and it lives on the other side of the mock.
  //
  // The defect: migration passed the reassigned project alongside the untouched
  // store array, so the filter matched nothing and the document uploaded with
  // `sprints: []` while `projectsUploaded++` still reported success.
  describe('sprint remapping when the project ID is reassigned', () => {
    const originalSprints = mockProjectState.sprints

    const sprintsFor = (projectId: string, prefix: string) => [
      {
        id: `${prefix}-s1`,
        projectId,
        sprintNumber: 1,
        sprintStartDate: '2024-01-15',
        sprintFinishDate: '2024-01-26',
        doneValue: 20,
        includedInForecast: true,
        createdAt: '2024-01-01T00:00:00Z',
        updatedAt: '2024-01-01T00:00:00Z',
      },
      {
        id: `${prefix}-s2`,
        projectId,
        sprintNumber: 2,
        sprintStartDate: '2024-01-29',
        sprintFinishDate: '2024-02-09',
        doneValue: 25,
        includedInForecast: true,
        createdAt: '2024-01-01T00:00:00Z',
        updatedAt: '2024-01-01T00:00:00Z',
      },
    ]

    beforeEach(async () => {
      const actual = await vi.importActual<
        typeof import('./firestore-converters')
      >('./firestore-converters')
      mockProjectToFirestoreDoc.mockImplementation(actual.projectToFirestoreDoc)
      mockProjectState.sprints = [
        ...sprintsFor('p1', 'alpha'),
        ...sprintsFor('p2', 'beta'),
      ]
    })

    afterEach(() => {
      mockProjectState.sprints = originalSprints
      mockProjectToFirestoreDoc.mockReset()
      mockProjectToFirestoreDoc.mockReturnValue({ name: 'mock-doc' })
    })

    // CONTROL. Separates "reassignment causes the loss" from "the converter
    // never returns sprints here at all" — without it, the assertions below
    // pass just as happily against a converter that is broken for every input,
    // or against a harness where the real implementation never got installed.
    it('CONTROL — with no reassignment, sprints reach the uploaded document', async () => {
      await migrateLocalToCloud('uid-1', testProfile)

      const [savedId, doc] = mockSaveProjectImmediate.mock.calls[0]
      expect(savedId).toBe('p1')
      expect(doc.sprints).toHaveLength(2)
      expect(doc.sprints.map((s: { id: string }) => s.id)).toEqual([
        'alpha-s1',
        'alpha-s2',
      ])
    })

    it('carries the sprints across an ID another account holds, remapped to the new ID', async () => {
      mockReadProjectFromServer.mockImplementation((id: string) =>
        id === 'p1' ? Promise.resolve(othersDoc) : Promise.reject(denied())
      )

      await migrateLocalToCloud('uid-1', testProfile)

      const [newId, doc] = mockSaveProjectImmediate.mock.calls[0]
      expect(newId).not.toBe('p1')
      expect(doc.sprints).toHaveLength(2)
      // Every sprint must point at the id the document is actually saved under;
      // otherwise it is orphaned inside its own project document.
      for (const s of doc.sprints) expect(s.projectId).toBe(newId)
    })

    it('carries the sprints when a refused create at its own id forces a new ID', async () => {
      mockSaveProjectImmediate.mockImplementation((id: string) =>
        id === 'p1' ? Promise.reject(denied()) : Promise.resolve(undefined)
      )

      await migrateLocalToCloud('uid-1', testProfile)

      // calls[0] is the refused create at 'p1'; calls[1] is the one under the new id.
      expect(mockSaveProjectImmediate.mock.calls[0][0]).toBe('p1')
      const [newId, doc] = mockSaveProjectImmediate.mock.calls[1]
      expect(newId).not.toBe('p1')
      expect(doc.sprints).toHaveLength(2)
      for (const s of doc.sprints) expect(s.projectId).toBe(newId)
    })

    it('does NOT mint new sprint IDs — migration moves a project, it does not copy one', async () => {
      mockReadProjectFromServer.mockImplementation((id: string) =>
        id === 'p1' ? Promise.resolve(othersDoc) : Promise.reject(denied())
      )

      await migrateLocalToCloud('uid-1', testProfile)

      const [, doc] = mockSaveProjectImmediate.mock.calls[0]
      // ⚠️ import-utils.ts's copy path DOES mint new sprint ids, because the
      // original survives alongside the copy. Migration has no such twin, so
      // regenerating here would churn ids for nothing. Same-looking code,
      // different situation — do not "fix" this toward the copy path.
      expect(doc.sprints.map((s: { id: string }) => s.id)).toEqual([
        'alpha-s1',
        'alpha-s2',
      ])
    })

    it('keeps each project to its own sprints when every ID is reassigned', async () => {
      mockSaveProjectImmediate.mockImplementation((id: string) =>
        id === 'p1' || id === 'p2' ? Promise.reject(denied()) : Promise.resolve(undefined)
      )

      await migrateLocalToCloud('uid-1', testProfile)

      const saved = mockSaveProjectImmediate.mock.calls.filter(([id]) => id !== 'p1' && id !== 'p2')
      const [alphaId, alphaDoc] = saved[0]
      const [betaId, betaDoc] = saved[1]
      expect(alphaId).not.toBe('p1')
      expect(alphaId).not.toBe(betaId)
      expect(alphaDoc.sprints.map((s: { id: string }) => s.id)).toEqual([
        'alpha-s1',
        'alpha-s2',
      ])
      expect(betaDoc.sprints.map((s: { id: string }) => s.id)).toEqual([
        'beta-s1',
        'beta-s2',
      ])
    })
  })

  it('reports every reassignment by name, as a notice and not an error, so the switch still completes', async () => {
    mockReadProjectFromServer.mockResolvedValue(othersDoc)

    const result = await migrateLocalToCloud('uid-1', testProfile)

    // A reassignment is never passed off as a plain success: it is named. But it is not an
    // error either (v0.54.9): every caller keeps the mode local on any error.
    expect(result.errors).toEqual([])
    expect(result.reassigned).toEqual(['Project Alpha', 'Project Beta'])
  })

  // E1 (profile email binding, v0.54.6): the profile row is not the user's data, and the
  // sign-in writer (writeUserProfile) rewrites it on every auth resolution. A refused profile
  // write is logged and must not fail the migration: UploadConfirmPanel switches to cloud mode
  // only when result.errors is empty, and by then every project has been uploaded.
  describe('profile upload', () => {
    it('a failed profile upload is logged, and the migration still succeeds', async () => {
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
      try {
        mockUpsertProfile.mockRejectedValue(new Error('permission-denied'))

        const result = await migrateLocalToCloud('uid-1', testProfile)

        expect(result.errors).toEqual([])
        expect(result.projectsUploaded).toBe(2)
        expect(result.settingsUploaded).toBe(true)
        expect(consoleError).toHaveBeenCalledWith('Profile upload failed:', expect.any(Error))
      } finally {
        consoleError.mockRestore()
      }
    })

    it('a successful profile upload still succeeds, sending the email as Auth gives it', async () => {
      const asGiven: FirestoreProfileDoc = { ...testProfile, email: 'Mixed.Case@Example.COM' }

      const result = await migrateLocalToCloud('uid-1', asGiven)

      expect(result.errors).toEqual([])
      expect(mockUpsertProfile).toHaveBeenCalledTimes(1)
      expect(mockUpsertProfile).toHaveBeenCalledWith('uid-1', asGiven)
    })
  })
})
