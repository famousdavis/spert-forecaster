// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// T4, FX2 (ACCOUNT-CONTRACT §7.1 K1, §7.4, D6; Rev-ACCT-FCPR-C -02 = Rev-ACCT-FCPR-L -01): the person's choice at the
// result screen's Close decides "Keep a copy in this browser", whatever listing runs between the move and Close. In the
// app a listing runs at every snapshot (`useUploadOffer.onRows`), and the move's own create raises one. The emulator
// case with the real snapshot listener is `emu/keep.emu.test.ts`.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

vi.mock('firebase/firestore', async () => (await import('./acctFake')).firestoreMock())
vi.mock('@/shared/firebase/config', async () => (await import('./acctFake')).configMock())

import { fake, PROJECTS, browserProjects, lsEntries, project, seedBrowser, sprint } from './acctFake'
import { closeResult, moveItems, type MoveResult } from '../lib/upload'
import { listCandidates, runPerAccountPhase, type Listing } from '../lib/perAccount'
import { getRecord, type UploadRecord } from '../lib/records'
import { endSession } from '../lib/sessionEnd'

const UID = 'uid-alice'
const P = project('p-local', 'Harbor')
const S = [sprint('s-1', 'p-local')]
const MOVED_LINE = 'spert_acct:movedLine'
const listing = () => listCandidates(UID, fake.rows())
const phase = () => runPerAccountPhase({ uid: UID, rows: fake.rows(), settledByRestoreWithHint: false, inviteTokenPresent: false })
const movedLine = () => JSON.parse(localStorage.getItem(MOVED_LINE) ?? 'null') as { n: number } | null
const ids = () => browserProjects().map((p) => p.id)

/**
 * Web Locks grant one name's requests in the order asked (FIFO), as the browser does (the fallback lock polls). A
 * request asked for with `tagNext` set notes, when it is granted, the state of `watch`'s record at that moment.
 */
let tagNext: { watch: string; at: (rec: UploadRecord | null) => void } | null = null
function fifoLocks() {
  const chains = new Map<string, Promise<unknown>>()
  const request = (name: string, cb: () => unknown) => {
    const tag = tagNext
    tagNext = null
    const run = (chains.get(name) ?? Promise.resolve()).then(() => {
      tag?.at(getRecord(UID, 'local', tag.watch))
      return cb()
    })
    chains.set(name, run.catch(() => {}))
    return run
  }
  vi.stubGlobal('navigator', { ...navigator, locks: { request } })
}

/**
 * The snapshot the move's own create raises (latency compensation): a listing over the rows with the new document,
 * asked for while the item's record is still `pending`, so it waits on the account lock the move holds.
 */
type Raised = { recAtRaise: UploadRecord | null; recAtRun: UploadRecord | null | undefined; done: Promise<Listing> }
function raiseListingAtCreate(watch: string): { raised: Raised[]; restore: () => void } {
  const raised: Raised[] = []
  const real = fake.setDoc
  fake.setDoc = async (ref, data, opts) => {
    const creating = ref.path.startsWith(`${PROJECTS}/`) && !fake.docs.has(ref.path)
    const out = await real(ref, data, opts)
    if (creating) {
      const r: Raised = { recAtRaise: getRecord(UID, 'local', watch), recAtRun: undefined, done: Promise.resolve(null as never) }
      tagNext = { watch, at: (rec) => { r.recAtRun = rec } }
      r.done = listing()
      raised.push(r)
    }
    return out
  }
  return { raised, restore: () => { fake.setDoc = real } }
}

async function moveRaisingListing(items: { src: 'local'; id: string }[], watch = 'p-local') {
  const { raised, restore } = raiseListingAtCreate(watch)
  let results: MoveResult[]
  try {
    results = await moveItems(UID, items)
  } finally {
    restore()
  }
  const settled = await Promise.all(raised.map((r) => r.done))
  return { results, raised, settled }
}

beforeEach(() => {
  localStorage.clear()
  fake.reset()
  seedBrowser([P], S)
  fifoLocks()
})
afterEach(() => {
  vi.unstubAllGlobals()
})

describe('FX2: a listing raised by the move\'s own create, before `moved` is written, then Close', () => {
  it('Keep ticked: the copy stays, its record becomes kept, no moved line', async () => {
    const { results, raised, settled } = await moveRaisingListing([{ src: 'local', id: 'p-local' }])
    // The interleaving: raised while `pending`, run once the move released the lock, so after `moved` was written.
    expect(raised.map((r) => r.recAtRaise?.state)).toEqual(['pending'])
    expect(raised.map((r) => r.recAtRun?.state)).toEqual(['moved'])
    expect(settled[0].candidates).toEqual([]) // on the result screen: not offered again
    expect(ids()).toEqual(['p-local'])
    expect(await closeResult(UID, results, true)).toEqual({ removed: 0, kept: 1, stayed: 0 })
    expect([ids(), getRecord(UID, 'local', 'p-local')?.state, movedLine()]).toEqual([['p-local'], 'kept', null])
  })

  it('Keep not ticked: Close removes the copy and writes the moved line', async () => {
    const { results, raised } = await moveRaisingListing([{ src: 'local', id: 'p-local' }])
    expect(raised.map((r) => [r.recAtRaise?.state, r.recAtRun?.state])).toEqual([['pending', 'moved']])
    expect(ids()).toEqual(['p-local'])
    expect(await closeResult(UID, results, false)).toEqual({ removed: 1, kept: 0, stayed: 0 })
    expect([ids(), getRecord(UID, 'local', 'p-local'), movedLine()?.n]).toEqual([[], null, 1])
  })
})

describe('FX2: a listing after `moved` is written (a later snapshot, the move returned), then Close', () => {
  it('Keep ticked: the copy stays, its record becomes kept, no moved line', async () => {
    const results = await moveItems(UID, [{ src: 'local', id: 'p-local' }])
    expect(getRecord(UID, 'local', 'p-local')?.state).toBe('moved')
    expect((await listing()).candidates).toEqual([])
    expect([ids(), getRecord(UID, 'local', 'p-local')?.state, movedLine()]).toEqual([['p-local'], 'moved', null])
    expect(await closeResult(UID, results, true)).toEqual({ removed: 0, kept: 1, stayed: 0 })
    expect([ids(), getRecord(UID, 'local', 'p-local')?.state, movedLine()]).toEqual([['p-local'], 'kept', null])
  })

  it('Keep not ticked: Close removes the copy and writes the moved line', async () => {
    const results = await moveItems(UID, [{ src: 'local', id: 'p-local' }])
    await listing()
    expect(ids()).toEqual(['p-local'])
    expect(await closeResult(UID, results, false)).toEqual({ removed: 1, kept: 0, stayed: 0 })
    expect([ids(), getRecord(UID, 'local', 'p-local'), movedLine()?.n]).toEqual([[], null, 1])
  })
})

describe('FX2: a listing never writes a record for an item this page is moving', () => {
  // Two browser projects alike (same name, `createdAt`, `_originRef` and content, no sprints): the first one's new
  // account copy is recognised for the second by rung (c). The listing the first create raises runs between the two
  // moves, while the second has no record yet.
  const TWIN = project('p-twin', 'Harbor')
  const A = project('p-local', 'Harbor')

  it('both move, and Close without Keep removes both: the listing wrote no kept record for the twin', async () => {
    seedBrowser([A, TWIN], [])
    const { results, raised } = await moveRaisingListing(
      [{ src: 'local', id: 'p-local' }, { src: 'local', id: 'p-twin' }], 'p-twin',
    )
    // The first create's listing ran between the two moves, the twin with no record of its own yet.
    expect(raised.map((r) => r.recAtRun?.state ?? null)).toEqual([null, 'moved'])
    expect(results.map((r) => r.status)).toEqual(['moved', 'moved'])
    expect(await closeResult(UID, results, false)).toEqual({ removed: 2, kept: 0, stayed: 0 })
    expect([ids(), lsEntries('spert_acct:upload:'), movedLine()?.n]).toEqual([[], [], 2])
  })

  it('after Close the same listing records a recognised project as before (the guard ends at Close)', async () => {
    seedBrowser([A], [])
    const results = await moveItems(UID, [{ src: 'local', id: 'p-local' }])
    await closeResult(UID, results, true)
    seedBrowser([A, TWIN], [])
    expect((await listing()).candidates).toEqual([])
    expect(getRecord(UID, 'local', 'p-twin')?.state).toBe('kept')
  })
})

describe('FX2: a page that dies, or a session that ends, on the result screen leaves its records for the next phase', () => {
  it('no Close: later listings leave the moved record; the next per-account phase removes the copy on a match', async () => {
    await moveItems(UID, [{ src: 'local', id: 'p-local' }])
    await listing()
    endSession()
    await listing()
    expect([ids(), getRecord(UID, 'local', 'p-local')?.state]).toEqual([['p-local'], 'moved'])
    await phase()
    expect([ids(), getRecord(UID, 'local', 'p-local'), movedLine()?.n]).toEqual([[], null, 1])
  })
})
