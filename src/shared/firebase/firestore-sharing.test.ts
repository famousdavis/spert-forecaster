// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

// Lesson 69 / mock pattern mirrored from profileWrites.test.ts: hoist spies
// via vi.hoisted so they exist before vi.mock factories execute.
//
// Mock model: `doc(db, collection, uid)` returns a tagged ref that includes
// the collection + uid so the `getDoc` mock can dispatch per-key behavior.
// This mirrors the per-uid mock pattern needed to exercise the partial-failure
// paths in `getProjectMembers` (one profile read rejects, others fulfill).

type MockSnap =
  | { exists: () => true; data: () => Record<string, unknown> }
  | { exists: () => false; data: () => undefined }

const fulfilled = (data: Record<string, unknown>): MockSnap => ({
  exists: () => true,
  data: () => data,
})
const missing = (): MockSnap => ({
  exists: () => false,
  data: () => undefined,
})

// v0.54.2 (F1): `doc` throws as the SDK's does. The SDK joins its arguments,
// drops EMPTY segments, and throws `invalid-argument` synchronously when the
// count left is odd — so `doc(db, profiles, '')` and `doc(db, profiles, 'a/b')`
// throw, and `doc(db, profiles, '[deleted-user]')` does not. A fake that never
// throws made a held-project test pass on the broken code: `''` became the
// unconfigured key `spertforecaster_profiles/`, whose read merely rejected
// inside `allSettled`. Calibrated against the real SDK by the first test in
// "a held project" below.
const spies = vi.hoisted(() => ({
  docSpy: vi.fn((_db: unknown, col: string, uid: string) => {
    const segments = [col, uid].join('/').split('/').filter((s) => s.length > 0)
    if (segments.length % 2 !== 0) {
      throw Object.assign(
        new Error(`Invalid document reference. Document references must have an even number of segments, but ${segments.join('/')} has ${segments.length}.`),
        { code: 'invalid-argument' }
      )
    }
    return { __ref: true, col, uid, path: segments.join('/') }
  }),
  // getDoc is configured per-test via the snapMap below.
  getDocSpy: vi.fn(),
}))
const { docSpy, getDocSpy } = spies

vi.mock('firebase/firestore', async () => {
  const actual = await vi.importActual<typeof import('firebase/firestore')>(
    'firebase/firestore'
  )
  return {
    ...actual,
    doc: spies.docSpy,
    getDoc: spies.getDocSpy,
  }
})

// Provide a non-null `db` so the early-return guard does not fire.
vi.mock('./config', () => ({
  db: {} as unknown,
}))

// Import AFTER mocks so the SUT resolves to the mocked firestore module.
import { getProjectMembers } from './firestore-sharing'

// Per-key dispatch table populated by each test before invoking the SUT.
type DispatchEntry =
  | { kind: 'fulfilled'; snap: MockSnap }
  | { kind: 'rejected'; reason: unknown }

let dispatch: Map<string, DispatchEntry>

beforeEach(() => {
  docSpy.mockClear()
  getDocSpy.mockReset()
  dispatch = new Map()
  getDocSpy.mockImplementation(async (ref: { col: string; uid: string }) => {
    const key = `${ref.col}/${ref.uid}`
    const entry = dispatch.get(key)
    if (!entry) {
      throw new Error(`unconfigured mock key: ${key}`)
    }
    if (entry.kind === 'rejected') throw entry.reason
    return entry.snap
  })
})

const PROJECT_ID = 'proj-1'
const PROJECT_KEY = `spertforecaster_projects/${PROJECT_ID}`
const profileKey = (uid: string) => `spertforecaster_profiles/${uid}`

describe('getProjectMembers', () => {
  it('returns owner first, then members in entry order — happy path', async () => {
    dispatch.set(
      PROJECT_KEY,
      {
        kind: 'fulfilled',
        snap: fulfilled({
          owner: 'owner-uid',
          members: { 'mem-a': 'editor', 'mem-b': 'viewer' },
        }),
      }
    )
    dispatch.set(profileKey('owner-uid'), {
      kind: 'fulfilled',
      snap: fulfilled({ email: 'owner@x.com', displayName: 'Owner Name', photoURL: null, lastSignIn: '' }),
    })
    dispatch.set(profileKey('mem-a'), {
      kind: 'fulfilled',
      snap: fulfilled({ email: 'a@x.com', displayName: 'A Member', photoURL: null, lastSignIn: '' }),
    })
    dispatch.set(profileKey('mem-b'), {
      kind: 'fulfilled',
      snap: fulfilled({ email: 'b@x.com', displayName: 'B Member', photoURL: null, lastSignIn: '' }),
    })

    const result = await getProjectMembers(PROJECT_ID)

    expect(result).toHaveLength(3)
    expect(result[0]).toEqual({ uid: 'owner-uid', email: 'owner@x.com', displayName: 'Owner Name', role: 'owner' })
    expect(result[1]).toEqual({ uid: 'mem-a', email: 'a@x.com', displayName: 'A Member', role: 'editor' })
    expect(result[2]).toEqual({ uid: 'mem-b', email: 'b@x.com', displayName: 'B Member', role: 'viewer' })
  })

  it('owner profile rejects — returns owner with placeholder, members fully populated, console.warn fires', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

    dispatch.set(PROJECT_KEY, {
      kind: 'fulfilled',
      snap: fulfilled({
        owner: 'owner-uid',
        members: { 'mem-a': 'editor', 'mem-b': 'viewer' },
      }),
    })
    dispatch.set(profileKey('owner-uid'), { kind: 'rejected', reason: new Error('permission-denied') })
    dispatch.set(profileKey('mem-a'), {
      kind: 'fulfilled',
      snap: fulfilled({ email: 'a@x.com', displayName: 'A Member', photoURL: null, lastSignIn: '' }),
    })
    dispatch.set(profileKey('mem-b'), {
      kind: 'fulfilled',
      snap: fulfilled({ email: 'b@x.com', displayName: 'B Member', photoURL: null, lastSignIn: '' }),
    })

    const result = await getProjectMembers(PROJECT_ID)

    expect(result).toHaveLength(3)
    expect(result[0]).toEqual({ uid: 'owner-uid', email: '', displayName: '', role: 'owner' })
    expect(result[1]!.email).toBe('a@x.com')
    expect(result[2]!.email).toBe('b@x.com')
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('profile fetch failed for owner-uid'),
      expect.any(Error)
    )

    warnSpy.mockRestore()
  })

  it('one member profile rejects — that entry placeholders, others populated, console.warn fires', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

    dispatch.set(PROJECT_KEY, {
      kind: 'fulfilled',
      snap: fulfilled({
        owner: 'owner-uid',
        members: { 'mem-a': 'editor', 'mem-b': 'viewer' },
      }),
    })
    dispatch.set(profileKey('owner-uid'), {
      kind: 'fulfilled',
      snap: fulfilled({ email: 'owner@x.com', displayName: 'Owner Name', photoURL: null, lastSignIn: '' }),
    })
    dispatch.set(profileKey('mem-a'), { kind: 'rejected', reason: new Error('network blip') })
    dispatch.set(profileKey('mem-b'), {
      kind: 'fulfilled',
      snap: fulfilled({ email: 'b@x.com', displayName: 'B Member', photoURL: null, lastSignIn: '' }),
    })

    const result = await getProjectMembers(PROJECT_ID)

    expect(result).toHaveLength(3)
    expect(result[0]!.email).toBe('owner@x.com')
    expect(result[1]).toEqual({ uid: 'mem-a', email: '', displayName: '', role: 'editor' })
    expect(result[2]!.email).toBe('b@x.com')
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('profile fetch failed for mem-a'),
      expect.any(Error)
    )
    // Only one rejection => exactly one warn.
    expect(warnSpy).toHaveBeenCalledTimes(1)

    warnSpy.mockRestore()
  })

  it('member profile doc missing — entry placeholders quietly, no warn (existing behavior)', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

    dispatch.set(PROJECT_KEY, {
      kind: 'fulfilled',
      snap: fulfilled({
        owner: 'owner-uid',
        members: { 'mem-a': 'editor' },
      }),
    })
    dispatch.set(profileKey('owner-uid'), {
      kind: 'fulfilled',
      snap: fulfilled({ email: 'owner@x.com', displayName: 'Owner Name', photoURL: null, lastSignIn: '' }),
    })
    dispatch.set(profileKey('mem-a'), { kind: 'fulfilled', snap: missing() })

    const result = await getProjectMembers(PROJECT_ID)

    expect(result).toHaveLength(2)
    expect(result[1]).toEqual({ uid: 'mem-a', email: '', displayName: '', role: 'editor' })
    expect(warnSpy).not.toHaveBeenCalled()

    warnSpy.mockRestore()
  })

  it('project doc missing — returns empty array, no profile reads attempted', async () => {
    dispatch.set(PROJECT_KEY, { kind: 'fulfilled', snap: missing() })

    const result = await getProjectMembers(PROJECT_ID)

    expect(result).toEqual([])
    // Only the project read should have happened — no profile fetches.
    expect(getDocSpy).toHaveBeenCalledTimes(1)
  })
})

// Regression: the sharing panel's member row has no uid fallback, so a profile
// with neither name nor email produced a BLANK row, not even a UID.
// getProjectMembers resolved profiles against spertforecaster_profiles only,
// which is written on THIS app's sign-in. The cross-app invitation Cloud
// Function resolves an invitee by Firebase Auth (getUserByEmail, since landing
// v2.6.3) and then writes only members.{uid}; it never seeds a per-app
// profile. Anyone who had used
// another SPERT app but never opened Forecaster therefore had no per-app
// profile at all.
// Suite-wide sweep 2026-07-29; first found in SPERT Story Map v0.49.3.
describe('getProjectMembers — suite profile fallback', () => {
  const OWNER = 'owner-uid-0000000000000000'
  const MEMBER = 'nT5V5xk8pcNHpHE7IjMxJtmQBPa2'
  const suiteKey = (uid: string) => `spertsuite_profiles/${uid}`

  beforeEach(() => {
    dispatch.set(PROJECT_KEY, {
      kind: 'fulfilled',
      snap: fulfilled({ owner: OWNER, members: { [MEMBER]: 'editor' } }),
    })
    dispatch.set(profileKey(OWNER), {
      kind: 'fulfilled',
      snap: fulfilled({ displayName: 'William W Davis', email: 'davisw2@ufl.edu' }),
    })
  })

  it('falls back to spertsuite_profiles when the per-app profile is missing', async () => {
    dispatch.set(profileKey(MEMBER), { kind: 'fulfilled', snap: missing() })
    dispatch.set(suiteKey(MEMBER), {
      kind: 'fulfilled',
      snap: fulfilled({ displayName: 'William W Davis', email: 'famousdavispmp@gmail.com' }),
    })

    const result = await getProjectMembers(PROJECT_ID)
    const m = result.find((x) => x.uid === MEMBER)
    expect(m?.email).toBe('famousdavispmp@gmail.com')
    expect(m?.displayName).toBe('William W Davis')
  })

  it('does not read the suite mirror when the per-app profile exists', async () => {
    dispatch.set(profileKey(MEMBER), {
      kind: 'fulfilled',
      snap: fulfilled({ displayName: 'Local Profile', email: 'local@example.com' }),
    })
    dispatch.set(suiteKey(MEMBER), {
      kind: 'fulfilled',
      snap: fulfilled({ displayName: 'Suite Profile', email: 'suite@example.com' }),
    })

    const result = await getProjectMembers(PROJECT_ID)
    expect(result.find((x) => x.uid === MEMBER)?.displayName).toBe('Local Profile')
    const readKeys = docSpy.mock.calls.map((c) => `${c[1]}/${c[2]}`)
    expect(readKeys).not.toContain(suiteKey(MEMBER))
  })

  it('only re-reads the uids that actually missed', async () => {
    // Owner resolves per-app; only MEMBER should reach the mirror.
    dispatch.set(profileKey(MEMBER), { kind: 'fulfilled', snap: missing() })
    dispatch.set(suiteKey(MEMBER), {
      kind: 'fulfilled',
      snap: fulfilled({ email: 'famousdavispmp@gmail.com' }),
    })

    await getProjectMembers(PROJECT_ID)
    const suiteReads = docSpy.mock.calls
      .map((c) => `${c[1]}/${c[2]}`)
      .filter((k) => k.startsWith('spertsuite_profiles/'))
    expect(suiteReads).toEqual([suiteKey(MEMBER)])
  })

  it('leaves the member blank when neither profile exists', async () => {
    dispatch.set(profileKey(MEMBER), { kind: 'fulfilled', snap: missing() })
    dispatch.set(suiteKey(MEMBER), { kind: 'fulfilled', snap: missing() })

    const result = await getProjectMembers(PROJECT_ID)
    const m = result.find((x) => x.uid === MEMBER)
    expect(m?.email).toBe('')
    expect(m?.displayName).toBe('')
  })
})

describe('getProjectMembers — W4: profiles and roles are shown as text only', () => {
  it('a profile field that is not text shows as empty, and a role that is neither editor nor viewer shows as viewer (known-bad: an object reached the member row)', async () => {
    dispatch.set(PROJECT_KEY, {
      kind: 'fulfilled',
      snap: fulfilled({ owner: 'owner-uid', members: { 'mem-a': { role: 'editor' }, 'mem-b': 'editor', 'mem-c': 'owner' } }),
    })
    dispatch.set(profileKey('owner-uid'), { kind: 'fulfilled', snap: fulfilled({ displayName: { $: 1 }, email: ['x'] }) })
    dispatch.set(profileKey('mem-a'), { kind: 'fulfilled', snap: fulfilled({ displayName: 42, email: 'a@x.com' }) })
    dispatch.set(profileKey('mem-b'), { kind: 'fulfilled', snap: fulfilled({ displayName: 'B Member', email: null }) })
    dispatch.set(profileKey('mem-c'), { kind: 'fulfilled', snap: fulfilled({ displayName: 'C', email: 'c@x.com' }) })

    const result = await getProjectMembers(PROJECT_ID)

    expect(result).toEqual([
      { uid: 'owner-uid', email: '', displayName: '', role: 'owner' },
      { uid: 'mem-a', email: 'a@x.com', displayName: '', role: 'viewer' },
      { uid: 'mem-b', email: '', displayName: 'B Member', role: 'editor' },
      { uid: 'mem-c', email: 'c@x.com', displayName: 'C', role: 'viewer' },
    ])
  })

  it('a members field that is not a map lists the owner alone', async () => {
    dispatch.set(PROJECT_KEY, { kind: 'fulfilled', snap: fulfilled({ owner: 'owner-uid', members: 'abc' }) })
    dispatch.set(profileKey('owner-uid'), { kind: 'fulfilled', snap: fulfilled({ displayName: 'Owner', email: 'o@x.com' }) })
    expect(await getProjectMembers(PROJECT_ID)).toEqual([{ uid: 'owner-uid', email: 'o@x.com', displayName: 'Owner', role: 'owner' }])
  })
})

describe('getProjectMembers — a held project (v0.54.2, F1)', () => {
  // The only ids the calibration needs: the empty owner a hold writes, the deletion
  // sentinel, a members key holding '/', and two ordinary-looking controls.
  const CALIBRATION_IDS = ['abc', '', '[deleted-user]', 'a/b', ' ', '//']

  // Restored in afterEach, never inline: an inline restore is skipped when an
  // assertion before it fails, and the next test then counts that test's warnings.
  let warnSpy: ReturnType<typeof vi.spyOn>
  beforeEach(() => { warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {}) })
  afterEach(() => { warnSpy.mockRestore() })

  it('the fake `doc` throws exactly when the real SDK does (calibration; no read is issued, so no network)', async () => {
    const actual = await vi.importActual<typeof import('firebase/firestore')>('firebase/firestore')
    const { initializeApp } = await import('firebase/app')
    const app = initializeApp({ projectId: 'calibration-no-network', apiKey: 'x', appId: 'x' }, 'sharing-calibration')
    const realDb = actual.initializeFirestore(app, { localCache: actual.memoryLocalCache() })
    const throws = (make: () => unknown) => { try { make(); return 'ok' } catch (e) { return (e as { code?: string }).code } }
    const real = CALIBRATION_IDS.map((id) => throws(() => actual.doc(realDb, 'spertforecaster_profiles', id)))
    const fake = CALIBRATION_IDS.map((id) => throws(() => docSpy({}, 'spertforecaster_profiles', id)))
    expect(real).toEqual(['ok', 'invalid-argument', 'ok', 'invalid-argument', 'ok', 'invalid-argument'])
    expect(fake).toEqual(real)
  })

  it.each([
    ['an empty owner (what a hold writes)', ''],
    ['no owner field', undefined],
    ['an owner that is not text', 42],
    ['the deletion sentinel', '[deleted-user]'],
  ])('%s: the member list still loads, under a held owner row, and the owner is never read (known-bad: the owner-first doc() threw out of the map)', async (_label, owner) => {
    dispatch.set(PROJECT_KEY, {
      kind: 'fulfilled',
      snap: fulfilled({ ...(owner === undefined ? {} : { owner }), members: { 'mem-a': 'editor', 'mem-b': 'viewer' } }),
    })
    dispatch.set(profileKey('mem-a'), { kind: 'fulfilled', snap: fulfilled({ email: 'a@x.com', displayName: 'A Member' }) })
    dispatch.set(profileKey('mem-b'), { kind: 'fulfilled', snap: fulfilled({ email: 'b@x.com', displayName: 'B Member' }) })

    const result = await getProjectMembers(PROJECT_ID)

    expect(result).toEqual([
      { uid: '', email: '', displayName: '', role: 'owner', held: true },
      { uid: 'mem-a', email: 'a@x.com', displayName: 'A Member', role: 'editor' },
      { uid: 'mem-b', email: 'b@x.com', displayName: 'B Member', role: 'viewer' },
    ])
    const profileReads = docSpy.mock.calls.filter(([, col]) => col !== 'spertforecaster_projects').map(([, , uid]) => uid)
    expect(profileReads).toEqual(['mem-a', 'mem-b'])
    expect(warnSpy).not.toHaveBeenCalled()
  })

  it('a members key that doc() rejects shows as a placeholder row; the owner and the other members load (known-bad: a synchronous throw anywhere in the map hid the whole panel)', async () => {
    dispatch.set(PROJECT_KEY, {
      kind: 'fulfilled',
      snap: fulfilled({ owner: 'owner-uid', members: { 'a/b': 'editor', 'mem-b': 'viewer' } }),
    })
    dispatch.set(profileKey('owner-uid'), { kind: 'fulfilled', snap: fulfilled({ email: 'o@x.com', displayName: 'Owner' }) })
    dispatch.set(profileKey('mem-b'), { kind: 'fulfilled', snap: fulfilled({ email: 'b@x.com', displayName: 'B Member' }) })

    const result = await getProjectMembers(PROJECT_ID)

    expect(result).toEqual([
      { uid: 'owner-uid', email: 'o@x.com', displayName: 'Owner', role: 'owner' },
      { uid: 'a/b', email: '', displayName: '', role: 'editor' },
      { uid: 'mem-b', email: 'b@x.com', displayName: 'B Member', role: 'viewer' },
    ])
    expect(warnSpy).toHaveBeenCalledTimes(1)
    expect(String(warnSpy.mock.calls[0]![0])).toContain('a/b')
  })
})
