// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// --- Mocks (hoisted above the vi.mock factories via the `mock` name prefix) ---
const mockSetDoc = vi.fn()
const mockBatch = { set: vi.fn(), delete: vi.fn(), commit: vi.fn() }
const mockDeleteFieldSentinel = { __deleteField: true } as Record<string, unknown>

vi.mock('./config', () => ({ db: { __db: true }, auth: null }))
vi.mock('sonner', () => ({ toast: { error: vi.fn() } }))
vi.mock('firebase/firestore', () => ({
  collection: vi.fn(),
  doc: vi.fn(() => ({ __ref: true })),
  getDoc: vi.fn(),
  getDocs: vi.fn(),
  getDocsFromServer: vi.fn(),
  getDocFromServer: vi.fn(),
  writeBatch: vi.fn(() => mockBatch),
  setDoc: (...args: unknown[]) => mockSetDoc(...args),
  deleteDoc: vi.fn(),
  deleteField: () => mockDeleteFieldSentinel,
  onSnapshot: vi.fn(),
  query: vi.fn(),
  where: vi.fn(),
}))

import { deleteDoc, doc, getDoc, getDocFromServer, getDocs, getDocsFromServer, where, writeBatch } from 'firebase/firestore'
import {
  PROJECT_MERGE_FIELDS,
  SETTINGS_MERGE_FIELDS,
  CLEARABLE_PROJECT_FIELDS,
  SAVE_DEBOUNCE_MS,
  saveProject,
  saveProjectUpdateImmediate,
  readProjectFromServer,
  commitReplace,
  saveSettings,
  loadProjects,
  loadOwnedProjectIds,
} from './firestore-driver'
import type { FirestoreProjectDoc, FirestoreSettingsDoc } from './types'

// Runtime documentation of the mergeFields contract (C1/C2).
// Compile-time exhaustiveness is enforced inside firestore-driver.ts by the
// _PROJECT_WRITE_KEYS_GUARD and _SETTINGS_WRITE_KEYS_GUARD literals — these
// runtime asserts complement that with a hard pass/fail signal if either
// constant drifts from the documented contract.

describe('PROJECT_MERGE_FIELDS', () => {
  it('covers all writable FirestoreProjectDoc fields (excluding owner/members)', () => {
    expect(new Set(PROJECT_MERGE_FIELDS)).toEqual(new Set([
      'name', 'unitOfMeasure', 'sprintCadenceWeeks',
      'projectStartDate', 'projectFinishDate', 'firstSprintStartDate',
      'productivityAdjustments', 'milestones', 'sprints',
      'createdAt', 'updatedAt', '_originRef', '_changeLog', 'schemaVersion',
    ]))
  })

  it('does NOT contain owner or members (ACL fields must not be touched by debounced saves)', () => {
    expect(PROJECT_MERGE_FIELDS).not.toContain('owner' as never)
    expect(PROJECT_MERGE_FIELDS).not.toContain('members' as never)
  })

  it('every clearable field is also a merge field', () => {
    for (const field of CLEARABLE_PROJECT_FIELDS) {
      expect(PROJECT_MERGE_FIELDS).toContain(field as never)
    }
  })
})

describe('SETTINGS_MERGE_FIELDS', () => {
  it('covers all FirestoreSettingsDoc fields', () => {
    expect(new Set(SETTINGS_MERGE_FIELDS)).toEqual(new Set([
      'autoRecalculate', 'trialCount', 'defaultChartFontSize',
      'defaultCustomPercentile', 'defaultCustomPercentile2',
      'defaultResultsPercentiles', 'distributionsEnabled',
    ]))
  })
})

// --- mergeFields write contract (the production regression) ---
//
// The Firestore Web SDK throws
//   "Field 'X' is specified in your field mask but missing from your input data"
// when a mergeFields path is absent from the data object. A brand-new project
// created without the optional projectStartDate hit exactly this on its first
// debounced update. These tests assert the invariant the SDK enforces so the
// crash cannot regress even though setDoc is mocked here.

function makeProjectDoc(overrides: Partial<FirestoreProjectDoc> = {}): FirestoreProjectDoc {
  return {
    name: 'P',
    unitOfMeasure: 'points',
    productivityAdjustments: [],
    milestones: [],
    sprints: [],
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    owner: 'u1',
    members: {},
    _originRef: 'ws-1',
    _changeLog: [],
    schemaVersion: 1,
    ...overrides,
  } as FirestoreProjectDoc
}

async function flushDebounce() {
  await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS)
}

describe('saveProject → setDoc({ mergeFields }) write', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    mockSetDoc.mockReset().mockResolvedValue(undefined)
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('never lists a mask field that is absent from the payload (regression: projectStartDate crash)', async () => {
    // New project: optional scalars (projectStartDate/projectFinishDate/…) unset.
    saveProject('p1', makeProjectDoc())
    await flushDebounce()

    expect(mockSetDoc).toHaveBeenCalledTimes(1)
    const [, payload, options] = mockSetDoc.mock.calls[0] as [
      unknown,
      Record<string, unknown>,
      { mergeFields: string[] },
    ]
    for (const field of options.mergeFields) {
      expect(payload).toHaveProperty(field)
    }
  })

  it('re-adds a cleared optional scalar as deleteField() so it is removed server-side, not resurrected', async () => {
    saveProject('p1', makeProjectDoc()) // projectStartDate + firstSprintStartDate absent
    await flushDebounce()

    const [, payload, options] = mockSetDoc.mock.calls[0] as [
      unknown,
      Record<string, unknown>,
      { mergeFields: string[] },
    ]
    expect(payload.projectStartDate).toBe(mockDeleteFieldSentinel)
    expect(payload.firstSprintStartDate).toBe(mockDeleteFieldSentinel)
    expect(payload.sprintCadenceWeeks).toBe(mockDeleteFieldSentinel)
    // Still in the mask so the server-side delete actually happens.
    expect(options.mergeFields).toContain('projectStartDate')
    expect(options.mergeFields).toContain('firstSprintStartDate')
  })

  it('writes present optional scalars as their value, not a delete sentinel', async () => {
    saveProject('p1', makeProjectDoc({
      projectStartDate: '2026-02-01',
      firstSprintStartDate: '2026-02-03',
      sprintCadenceWeeks: 2,
    }))
    await flushDebounce()

    const [, payload] = mockSetDoc.mock.calls[0] as [unknown, Record<string, unknown>, unknown]
    expect(payload.projectStartDate).toBe('2026-02-01')
    expect(payload.firstSprintStartDate).toBe('2026-02-03')
    expect(payload.sprintCadenceWeeks).toBe(2)
  })

  it('never writes owner/members from the debounced save path', async () => {
    saveProject('p1', makeProjectDoc({ owner: 'u1', members: { u2: 'editor' } }))
    await flushDebounce()

    const [, payload, options] = mockSetDoc.mock.calls[0] as [
      unknown,
      Record<string, unknown>,
      { mergeFields: string[] },
    ]
    expect(payload).not.toHaveProperty('owner')
    expect(payload).not.toHaveProperty('members')
    expect(options.mergeFields).not.toContain('owner')
    expect(options.mergeFields).not.toContain('members')
  })
})

// v0.54.2 (f2a): an import's update of a project already in the cloud. It used
// saveProjectImmediate's full setDoc, writing owner and members from this
// browser's last snapshot: a stale copy re-admitted a member removed elsewhere,
// and could re-orphan a project just transferred to the importer. It now writes
// saveProject's mask, at once, and never owner or members.
describe('saveProjectUpdateImmediate → setDoc({ mergeFields }) write, sent at once', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    mockSetDoc.mockReset().mockResolvedValue(undefined)
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('writes without waiting, and never owner or members, whatever the cached copy holds (known-bad: a full setDoc of the cached ownership)', async () => {
    // The pre-transfer view: no owner, the importer an editor, a removed member still listed.
    await saveProjectUpdateImmediate('p1', makeProjectDoc({ owner: '', members: { u1: 'editor', removed: 'viewer' } }))
    expect(mockSetDoc).toHaveBeenCalledTimes(1)
    const [, payload, options] = mockSetDoc.mock.calls[0] as [unknown, Record<string, unknown>, { mergeFields?: string[] } | undefined]
    expect(options?.mergeFields).toBeDefined()
    expect(payload).not.toHaveProperty('owner')
    expect(payload).not.toHaveProperty('members')
    expect(options!.mergeFields).not.toContain('owner')
    expect(options!.mergeFields).not.toContain('members')
  })

  it('writes exactly what the debounced save writes for the same document', async () => {
    const data = makeProjectDoc({ projectStartDate: '2026-02-01', members: { u2: 'editor' } })
    await saveProjectUpdateImmediate('p1', data)
    saveProject('p1', data)
    await flushDebounce()
    expect(mockSetDoc).toHaveBeenCalledTimes(2)
    const [now, debounced] = mockSetDoc.mock.calls.map(([, payload, options]) => [payload, options])
    expect(now).toEqual(debounced)
  })

  it('the mask plus owner and members is every allowlisted project field: sixteen, no more, no fewer', () => {
    // Exhaustive both ways at compile time: a key missing from FirestoreProjectDoc, or one
    // FirestoreProjectDoc has and this lacks, fails `npm run typecheck`.
    const ALL_PROJECT_FIELDS: Record<keyof FirestoreProjectDoc, true> = {
      name: true, unitOfMeasure: true, sprintCadenceWeeks: true,
      projectStartDate: true, projectFinishDate: true, firstSprintStartDate: true,
      productivityAdjustments: true, milestones: true, sprints: true,
      createdAt: true, updatedAt: true, owner: true, members: true,
      _originRef: true, _changeLog: true, schemaVersion: true,
    }
    const keys = Object.keys(ALL_PROJECT_FIELDS)
    expect(keys).toHaveLength(16)
    expect(PROJECT_MERGE_FIELDS).toHaveLength(14)
    expect(new Set([...PROJECT_MERGE_FIELDS, 'owner', 'members'])).toEqual(new Set(keys))
  })
})

// v0.54.3 (f2b): a name-conflict Replace reads the original from the server and
// writes the winner's create and the original's delete as one batch.
describe('the Replace: readProjectFromServer and commitReplace', () => {
  beforeEach(() => {
    mockSetDoc.mockReset()
    mockBatch.set.mockReset()
    mockBatch.delete.mockReset()
    mockBatch.commit.mockReset().mockResolvedValue(undefined)
    vi.mocked(getDoc).mockReset()
    vi.mocked(getDocFromServer).mockReset()
    vi.mocked(deleteDoc).mockReset()
    vi.mocked(writeBatch).mockClear()
    vi.mocked(doc).mockReset().mockImplementation(((_db: unknown, _c: string, id: string) => ({ __ref: id })) as never)
  })
  afterEach(() => {
    vi.mocked(doc).mockReset().mockImplementation((() => ({ __ref: true })) as never)
  })

  it('D-U1 reads from the SERVER, never the cache, and gives null for a missing document (known-bad: getDoc, which answers offline from the stale cache)', async () => {
    const stored = makeProjectDoc({ members: { carol: 'viewer' } })
    vi.mocked(getDocFromServer)
      .mockResolvedValueOnce({ exists: () => true, data: () => stored } as never)
      .mockResolvedValueOnce({ exists: () => false, data: () => undefined } as never)
    expect([await readProjectFromServer('p1'), await readProjectFromServer('gone')]).toEqual([stored, null])
    expect(vi.mocked(getDocFromServer).mock.calls.map(([ref]) => ref)).toEqual([{ __ref: 'p1' }, { __ref: 'gone' }])
    expect(getDoc).not.toHaveBeenCalled()
  })

  it('D-U2 one batch: the winner\'s full document set and the original deleted, one commit; no setDoc or deleteDoc (known-bad: two separate writes)', async () => {
    const winner = makeProjectDoc({ members: { carol: 'viewer' } })
    await commitReplace('orig', 'win', winner)
    expect({
      batches: vi.mocked(writeBatch).mock.calls.length,
      set: mockBatch.set.mock.calls,
      del: mockBatch.delete.mock.calls,
      commits: mockBatch.commit.mock.calls.length,
      setDoc: mockSetDoc.mock.calls.length,
      deleteDoc: vi.mocked(deleteDoc).mock.calls.length,
    }).toEqual({ batches: 1, set: [[{ __ref: 'win' }, winner]], del: [[{ __ref: 'orig' }]], commits: 1, setDoc: 0, deleteDoc: 0 })
  })
})

describe('saveSettings → setDoc({ mergeFields }) write', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    mockSetDoc.mockReset().mockResolvedValue(undefined)
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('every mask field is present in the payload', async () => {
    const settings: FirestoreSettingsDoc = {
      autoRecalculate: true,
      trialCount: 10000,
      defaultChartFontSize: 'medium',
      defaultCustomPercentile: 85,
      defaultCustomPercentile2: 50,
      defaultResultsPercentiles: [50, 60, 70, 80, 90],
      distributionsEnabled: ['lognormal'],
    }
    saveSettings('u1', settings)
    await flushDebounce()

    const [, payload, options] = mockSetDoc.mock.calls[0] as [
      unknown,
      Record<string, unknown>,
      { mergeFields: string[] },
    ]
    for (const field of options.mergeFields) {
      expect(payload).toHaveProperty(field)
    }
  })
})


// ---------------------------------------------------------------------------
// Project-list query shape
// ---------------------------------------------------------------------------

/**
 * These pin the SHAPE of every query this driver runs against the projects
 * collection, because that shape is a security boundary.
 *
 * `firestore.rules` constrains `list` on this collection to
 * `owner == uid || members[uid] in ['editor', 'viewer']`, and Firestore
 * permits a list query only when its filter PROVES one branch of that. Drop
 * or widen a filter here and the query does not return more rows — it returns
 * PERMISSION_DENIED, and no project loads at all.
 *
 * Until 2026-08-19 the rule was `allow list: if isAuth()`, which let any
 * signed-in SPERT user read every project in the collection. The rule is now
 * membership-constrained and pinned by
 * rules-tests/project-collections-list.test.ts in the spert-landing-page repo.
 *
 * ⚠️ WHY THIS TEST EXISTS SEPARATELY FROM THAT ONE. That test runs the real
 * rules against an emulator, but it encodes these queries as written and lives
 * in ANOTHER repository — it cannot fail when this driver changes. This test
 * is the half that fails HERE, in the repo where the edit is made. Neither one
 * is redundant; together they close the loop.
 */
describe('projects collection — query shape required by the Firestore list rule', () => {
  beforeEach(() => {
    vi.mocked(where).mockClear()
    vi.mocked(getDocs).mockResolvedValue({ docs: [] } as never)
    vi.mocked(getDocsFromServer).mockResolvedValue({ docs: [] } as never)
  })

  it('loadProjects filters by owner and by each member role — never unfiltered', async () => {
    await loadProjects('uid-1')

    // Asserted as the full ordered call list, not `toHaveBeenCalledWith`: an
    // ADDITIONAL unconstrained query would pass the latter and is exactly the
    // regression that matters.
    expect(vi.mocked(where).mock.calls).toEqual([
      ['owner', '==', 'uid-1'],
      ['members.uid-1', '==', 'editor'],
      ['members.uid-1', '==', 'viewer'],
    ])
  })

  it('loadOwnedProjectIds filters by owner', async () => {
    await loadOwnedProjectIds('uid-1')

    expect(vi.mocked(where).mock.calls).toEqual([['owner', '==', 'uid-1']])
  })

  it('every projects query carries at least one filter', async () => {
    await loadProjects('uid-2')
    await loadOwnedProjectIds('uid-2')

    // The failure this guards is a query built with no `where` at all, which
    // is what the old rule permitted and the new one rejects outright.
    expect(vi.mocked(where).mock.calls.length).toBeGreaterThan(0)
    for (const call of vi.mocked(where).mock.calls) {
      expect(call.length).toBe(3)
      expect(String(call[0])).toMatch(/^(owner|members\.uid-2)$/)
    }
  })
})
