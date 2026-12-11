// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// T4 (ACCOUNT-CONTRACT §7.1, §7.4, I5–I7, R1, K3, K4, P1, P7, D21), against the rules-faithful fake.
import { describe, it, expect, beforeEach, vi } from 'vitest'

vi.mock('firebase/firestore', async () => (await import('./acctFake')).firestoreMock())
vi.mock('@/shared/firebase/config', async () => (await import('./acctFake')).configMock())

import { serverRows, fake, PROJECTS, SETTINGS, browserProjects, lsEntries, project, seedBrowser, seedBrowserSettings, sprint } from './acctFake'
import { closeResult, moveItems, retryPendingMoves } from '../lib/upload'
import { listCandidates, runPerAccountPhase } from '../lib/perAccount'
import { getRecord, putRecord } from '../lib/records'
import { endSession } from '../lib/sessionEnd'
import { withAccountLock } from '../lib/lock'
import { projectFingerprint } from '../lib/fingerprint'
import { prefsNotCarriedText } from '../lib/words'
import { dropOrphanKeptRecords } from '../lib/sessionSteps'

const UID = 'uid-alice'
const P = project('p-local', 'Harbor')
const S = [sprint('s-1', 'p-local')]
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const ALLOWLIST = ['name', 'unitOfMeasure', 'sprintCadenceWeeks', 'projectStartDate', 'projectFinishDate', 'firstSprintStartDate',
  'productivityAdjustments', 'milestones', 'sprints', 'createdAt', 'updatedAt', 'owner', 'members', '_originRef', '_changeLog', 'schemaVersion']
const created = () => fake.state.creates.map((p) => p.slice(PROJECTS.length + 1))
const listing = () => listCandidates(UID, fake.rows())
const phase = () => runPerAccountPhase({ uid: UID, rows: fake.rows(), settledByRestoreWithHint: false, inviteTokenPresent: false })
const editBrowser = (name: string) => seedBrowser([{ ...P, name, updatedAt: '2026-12-01T00:00:00.000Z' }], S)

beforeEach(() => {
  localStorage.clear()
  fake.reset()
  seedBrowser([P], S)
})

describe('the fake is rules-faithful (its control)', () => {
  it('refuses a get of a missing project exactly as one the person cannot read, and reads their own', async () => {
    await expect(fake.getDocFromServer({ path: `${PROJECTS}/nope` })).rejects.toMatchObject({ code: 'permission-denied' })
    fake.docs.set(`${PROJECTS}/bob`, { owner: 'uid-bob', members: {} })
    await expect(fake.getDocFromServer({ path: `${PROJECTS}/bob` })).rejects.toMatchObject({ code: 'permission-denied' })
    fake.docs.set(`${PROJECTS}/mine`, { owner: UID, members: {} })
    await expect(fake.getDocFromServer({ path: `${PROJECTS}/mine` })).resolves.toMatchObject({ exists: expect.any(Function) })
    await expect(fake.setDoc({ path: `${PROJECTS}/x` }, { owner: 'uid-bob' })).rejects.toMatchObject({ code: 'permission-denied' })
  })
})

describe('I5: a move creates a NEW account project, never writes an existing one', () => {
  it('a new crypto id, the sixteen keys, owner this uid, new sprint ids, the change log and origin carried (W-Q3)', async () => {
    fake.docs.set(`${PROJECTS}/p-local`, { owner: UID, members: {}, name: 'Older', sprints: [] })
    const spy = vi.spyOn(crypto, 'randomUUID')
    const [r] = await moveItems(UID, [{ src: 'local', id: 'p-local' }])
    expect(r.status).toBe('moved')
    const id = (r as { accountId: string }).accountId
    expect(id).toMatch(UUID)
    expect(spy).toHaveBeenCalled()
    expect(created()).toEqual([id])
    expect(fake.state.updates).toEqual([])
    expect(fake.docs.get(`${PROJECTS}/p-local`)).toMatchObject({ name: 'Older' })
    const doc = fake.docs.get(`${PROJECTS}/${id}`) as Record<string, unknown>
    expect(Object.keys(doc).every((k) => ALLOWLIST.includes(k))).toBe(true)
    expect(doc).toMatchObject({ owner: UID, members: {}, name: 'Harbor', _originRef: 'origin-1' })
    const sprints = doc.sprints as { id: string; projectId: string }[]
    expect(sprints.map((s) => s.projectId)).toEqual([id])
    expect(sprints[0].id).not.toBe('s-1')
    expect((doc._changeLog as { op: string; source?: string; id?: string }[]).at(-1)).toMatchObject({ op: 'import', source: 'cloud-migration', id: 'p-local' })
  })

  it('the pending record is written before the create', async () => {
    const seen: unknown[] = []
    const real = fake.setDoc
    fake.setDoc = async (ref, data, opts) => {
      if (ref.path.startsWith(PROJECTS)) seen.push(getRecord(UID, 'local', 'p-local'))
      return real(ref, data, opts)
    }
    try {
      await moveItems(UID, [{ src: 'local', id: 'p-local' }])
    } finally {
      fake.setDoc = real
    }
    expect(seen).toEqual([expect.objectContaining({ state: 'pending', accountId: created()[0] })])
  })
})

describe('I7: one account project per browser project with unchanged content', () => {
  it('retry after "couldn\'t reach your account": the record stays pending, the retry creates once', async () => {
    fake.state.offline = true
    const [first] = await moveItems(UID, [{ src: 'local', id: 'p-local' }])
    expect(first).toMatchObject({ status: 'failed', reason: "couldn't reach your account" })
    expect(getRecord(UID, 'local', 'p-local')?.state).toBe('pending')
    fake.state.offline = false
    await moveItems(UID, [{ src: 'local', id: 'p-local' }])
    await moveItems(UID, [{ src: 'local', id: 'p-local' }])
    expect(created()).toHaveLength(1)
  })

  it('a double click (two moves at once) makes one', async () => {
    await Promise.all([moveItems(UID, [{ src: 'local', id: 'p-local' }]), moveItems(UID, [{ src: 'local', id: 'p-local' }])])
    expect(created()).toHaveLength(1)
  })

  it('interrupted after the create (pending): the retry finds it and never creates a second (D21: no result screen; the retry removes the copy on a match)', async () => {
    fake.state.failSettingsReads = true
    await moveItems(UID, [{ src: 'local', id: 'p-local' }])
    expect([created().length, getRecord(UID, 'local', 'p-local')?.state]).toEqual([1, 'pending'])
    fake.state.failSettingsReads = false
    const retried = await retryPendingMoves(UID)
    expect(retried.map((r) => r.status)).toEqual(['moved'])
    expect([created().length, fake.state.updates]).toEqual([1, []])
    // The retry itself resolved it (FX2: a later listing resolves nothing).
    expect([browserProjects(), getRecord(UID, 'local', 'p-local')]).toEqual([[], null])
    expect(JSON.parse(localStorage.getItem('spert_acct:movedLine')!)).toMatchObject({ n: 1 })
  })

  it('D21 on a mismatch: a resumed move whose browser copy was edited leaves it, a candidate again, and adds no moved line', async () => {
    fake.state.failSettingsReads = true
    await moveItems(UID, [{ src: 'local', id: 'p-local' }])
    fake.state.failSettingsReads = false
    editBrowser('Harbor, edited before the retry')
    expect((await retryPendingMoves(UID)).map((r) => r.status)).toEqual(['moved'])
    expect([browserProjects().map((p) => p.name), getRecord(UID, 'local', 'p-local')]).toEqual([['Harbor, edited before the retry'], null])
    expect(localStorage.getItem('spert_acct:movedLine')).toBeNull()
    expect((await listing()).candidates.map((c) => c.id)).toEqual(['p-local'])
  })

  it('interrupted as moved with the copy present: the next phase removes it only on a fingerprint match (R1)', async () => {
    const [r] = await moveItems(UID, [{ src: 'local', id: 'p-local' }])
    expect(r.status).toBe('moved')
    editBrowser('Harbor, edited in another tab')
    const l = await phase()
    expect(browserProjects().map((p) => p.name)).toEqual(['Harbor, edited in another tab'])
    expect(getRecord(UID, 'local', 'p-local')).toBeNull()
    expect(l.candidates.map((c) => c.id)).toEqual(['p-local'])
  })

  it('P1: an edited pending project with nothing in the account is not created; it stays a candidate', async () => {
    putRecord(UID, 'local', 'p-local', { accountId: 'minted-1', at: 1, fp: 'f-old', state: 'pending', name: 'Harbor' })
    const [r] = await retryPendingMoves(UID)
    expect(r).toMatchObject({ status: 'skipped', why: 'changed-since-attempt' })
    expect(created()).toEqual([])
    expect((await listing()).candidates.map((c) => c.id)).toEqual(['p-local'])
  })
})

describe('I6 and Close (R1, §7.4)', () => {
  it('the colour and archive reach the account before the copy goes; Close removes the copy on a match', async () => {
    seedBrowserSettings({ projectPrefs: { 'p-local': { color: 'teal', archived: true } } })
    const results = await moveItems(UID, [{ src: 'local', id: 'p-local' }])
    const id = (results[0] as { accountId: string }).accountId
    expect((fake.docs.get(`${SETTINGS}/${UID}`) as { projectPrefs: Record<string, unknown> }).projectPrefs[id]).toEqual({ color: 'teal', archived: true })
    expect(browserProjects()).toHaveLength(1)
    expect(await closeResult(UID, results, false)).toEqual({ removed: 1, kept: 0, stayed: 0 })
    expect(browserProjects()).toEqual([])
    expect(JSON.parse(localStorage.getItem('spert-settings')!).state.projectPrefs).toEqual({})
  })

  it('a project edited during the move stays at Close, a candidate again', async () => {
    const results = await moveItems(UID, [{ src: 'local', id: 'p-local' }])
    editBrowser('Harbor 2')
    expect(await closeResult(UID, results, false)).toEqual({ removed: 0, kept: 0, stayed: 1 })
    expect((await listing()).candidates.map((c) => c.id)).toEqual(['p-local'])
  })

  it('"Keep a copy": kept with the fingerprint of what was sent, not a candidate until edited', async () => {
    const results = await moveItems(UID, [{ src: 'local', id: 'p-local' }])
    await closeResult(UID, results, true)
    expect(getRecord(UID, 'local', 'p-local')).toMatchObject({ state: 'kept', fp: projectFingerprint(P, S) })
    expect((await listing()).candidates).toEqual([])
    editBrowser('Harbor, kept and edited')
    expect((await listing()).candidates.map((c) => [c.id, c.counted])).toEqual([['p-local', true]])
  })

  it('an edit made during a move that is then kept makes it a candidate (the sent fingerprint, not the present one)', async () => {
    const results = await moveItems(UID, [{ src: 'local', id: 'p-local' }])
    editBrowser('Harbor, edited mid-move')
    await closeResult(UID, results, true)
    expect((await listing()).candidates.map((c) => c.id)).toEqual(['p-local'])
  })
})

describe('K4, K3, P7', () => {
  it('a pending record of ANY account excludes the project from every list', async () => {
    putRecord('uid-bob', 'local', 'p-local', { accountId: 'b-1', at: 1, fp: 'x', state: 'pending', name: 'Harbor' })
    expect((await listing()).candidates).toEqual([])
  })

  it('M25: a refused create drops its pending record; the project stays a candidate, for this account and any other', async () => {
    const real = fake.setDoc
    fake.setDoc = async (ref, data, opts) => {
      if (ref.path.startsWith(`${PROJECTS}/`) && !fake.docs.has(ref.path)) throw Object.assign(new Error('refused'), { code: 'permission-denied' })
      return real(ref, data, opts)
    }
    try {
      const [r] = await moveItems(UID, [{ src: 'local', id: 'p-local' }])
      expect(r).toMatchObject({ status: 'failed', reason: "the move didn't go through" })
    } finally {
      fake.setDoc = real
    }
    expect([created(), lsEntries('spert_acct:upload:')]).toEqual([[], []])
    expect((await listing()).candidates.map((c) => [c.id, c.counted])).toEqual([['p-local', true]])
    expect((await listCandidates('uid-bob', serverRows())).candidates.map((c) => c.id)).toEqual(['p-local'])
    expect(browserProjects().map((p) => p.id)).toEqual(['p-local'])
  })

  it('a locked move waiting on the network ends with its session and releases the lock; the record stays pending', async () => {
    fake.state.hangReads = true
    const moving = moveItems(UID, [{ src: 'local', id: 'p-local' }])
    await new Promise((r) => setTimeout(r, 10))
    endSession()
    expect((await moving)[0]).toMatchObject({ status: 'failed', reason: "couldn't reach your account" })
    await expect(withAccountLock(UID, () => 'free')).resolves.toBe('free')
    expect(getRecord(UID, 'local', 'p-local')?.state).toBe('pending')
  })

  it('P7: at the account\'s 1,000 colours and archives the project still moves, and W-2 says so', async () => {
    const full = Object.fromEntries(Array.from({ length: 1000 }, (_, i) => [`x${i}`, { color: 'blue' }]))
    fake.docs.set(`${SETTINGS}/${UID}`, { projectPrefs: full })
    seedBrowserSettings({ projectPrefs: { 'p-local': { color: 'teal' } } })
    const [r] = await moveItems(UID, [{ src: 'local', id: 'p-local' }])
    expect(r).toMatchObject({ status: 'moved', prefsRefused: true })
    expect(prefsNotCarriedText(1)).toBe("The color and archive of 1 project didn't come along: your account has reached its limit of 1,000.")
    expect(lsEntries('spert_acct:upload:')).toHaveLength(1)
  })
})

describe('whose store it is, and P5', () => {
  it('spert-data awaiting its decision, or holding an account\'s view, has no candidates (I1)', async () => {
    localStorage.setItem('spert_acct:legacyDecide', '1')
    expect((await listing()).candidates).toEqual([])
    localStorage.removeItem('spert_acct:legacyDecide')
    localStorage.setItem('spert-data', JSON.stringify({ state: { projects: [P], sprints: [], cloudAccountId: 'uid-bob' }, version: 0 }))
    expect((await listing()).candidates).toEqual([])
  })

  it('P5: a kept record of any account whose browser copy is gone goes; one whose copy is here stays', () => {
    putRecord('uid-bob', 'local', 'gone', { accountId: 'a', at: 1, fp: 'x', state: 'kept', name: 'Gone' })
    putRecord('uid-bob', 'local', 'p-local', { accountId: 'b', at: 1, fp: 'x', state: 'kept', name: 'Harbor' })
    dropOrphanKeptRecords()
    expect(lsEntries('spert_acct:upload:').map(([k]) => k)).toEqual(['spert_acct:upload:uid-bob:local:p-local'])
  })
})
