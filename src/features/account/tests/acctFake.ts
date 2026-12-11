// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { vi } from 'vitest'
import { FakeFieldPath, createMergeFieldsFirestore } from '@/shared/firebase/__fakes__/mergefields-firestore'
import type { Project, Sprint } from '@/shared/types'

/**
 * A RULES-FAITHFUL Firestore fake for the upload tests (ACCOUNT-CONTRACT §7.1, T4): never a mock that accepts a `get`
 * of a missing document. As `spertforecaster_projects`' rules do, it REFUSES (`permission-denied`) a get of a project
 * document that does not exist, exactly as it refuses one the person cannot read; a create must name the person as
 * `owner`; an update needs the owner (or an editor). The person may read and write only their own settings document,
 * which may be absent. Masked writes behave as the SDK's (`mergefields-firestore.ts`). Its control test is in
 * `T04-upload.test.ts`.
 *
 * Switches: `offline` (every call rejects `unavailable`), `hangReads` / `hangWrites` (never settle, as an ended
 * instance's do), `failSettingsReads` (the settings read rejects `unavailable`).
 */

const refusal = (code: string) => Object.assign(new Error(code), { code })
type Doc = Record<string, unknown>

export const PROJECTS = 'spertforecaster_projects'
export const SETTINGS = 'spertforecaster_settings'

export function createRulesFake() {
  const store = createMergeFieldsFirestore()
  const state = {
    uid: 'uid-alice',
    offline: false,
    hangReads: false,
    hangWrites: false,
    failSettingsReads: false,
    creates: [] as string[],
    updates: [] as string[],
    gets: [] as string[],
  }
  const isProject = (path: string) => path.startsWith(`${PROJECTS}/`)
  const ownSettings = (path: string) => path === `${SETTINGS}/${state.uid}`
  const readable = (d: Doc) => d.owner === state.uid || typeof (d.members as Doc | undefined)?.[state.uid] === 'string'

  async function getDocFromServer(ref: { path: string }) {
    state.gets.push(ref.path)
    if (state.hangReads) return new Promise<never>(() => {})
    if (state.offline) throw refusal('unavailable')
    const d = store.docs.get(ref.path)
    if (isProject(ref.path)) {
      if (!d || !readable(d)) throw refusal('permission-denied')
    } else if (!ownSettings(ref.path)) {
      throw refusal('permission-denied')
    } else if (state.failSettingsReads) {
      throw refusal('unavailable')
    }
    return { exists: () => d !== undefined, data: () => structuredClone(d) }
  }

  async function setDoc(ref: { path: string }, data: Doc, opts?: { mergeFields?: unknown[] }) {
    if (state.hangWrites) return new Promise<never>(() => {})
    if (state.offline) throw refusal('unavailable')
    if (isProject(ref.path)) {
      const existing = store.docs.get(ref.path)
      if (!existing) {
        if (opts?.mergeFields || data.owner !== state.uid) throw refusal('permission-denied')
        state.creates.push(ref.path)
      } else {
        state.updates.push(ref.path)
        if (existing.owner !== state.uid && (existing.members as Doc | undefined)?.[state.uid] !== 'editor') throw refusal('permission-denied')
      }
    } else if (!ownSettings(ref.path)) {
      throw refusal('permission-denied')
    }
    return store.setDoc(ref, data, opts as { mergeFields?: (string | FakeFieldPath)[] })
  }

  function reset() {
    store.reset()
    Object.assign(state, { uid: 'uid-alice', offline: false, hangReads: false, hangWrites: false, failSettingsReads: false })
    state.creates.length = 0
    state.updates.length = 0
    state.gets.length = 0
  }

  /**
   * The project rows the person can read, as the sync hands them over (raw documents by id). The fake's documents are
   * the server's, so every row is server-confirmed (FX13); `withPending` makes one carry this client's unsent write.
   */
  function rows(): TestRows {
    const out = new Map<string, Doc>()
    for (const [path, d] of store.docs) if (isProject(path) && readable(d)) out.set(path.slice(PROJECTS.length + 1), structuredClone(d))
    return serverRows(out)
  }

  return { ...store, state, getDocFromServer, setDoc, reset, rows }
}

export const fake = createRulesFake()

/**
 * Account rows for a listing (`accountRows.ts` `AccountRows`), mutable for tests. FX13: `confirmed` names the rows read
 * with `metadata.hasPendingWrites === false`; only those may identify (and remove) a held item.
 */
export type TestRows = Map<string, Record<string, unknown>> & { confirmed: Set<string> }

/** Rows as the server holds them: every row confirmed (the settle's read with nothing pending). */
export function serverRows(docs: Iterable<readonly [string, Record<string, unknown>]> = []): TestRows {
  const m = new Map<string, Record<string, unknown>>(docs)
  return Object.assign(m, { confirmed: new Set(m.keys()) })
}

/** FX13: `rows` with document `id` as a snapshot shows it while this client's write of `doc` is still pending. */
export function withPending(rows: TestRows, id: string, doc: Record<string, unknown>): TestRows {
  rows.set(id, doc)
  rows.confirmed.delete(id)
  return rows
}

/** The `firebase/firestore` module the code under test sees. */
export function firestoreMock() {
  return {
    doc: (_db: unknown, col: string, id: string) => fake.doc(_db, col, id),
    getDocFromServer: (ref: { path: string }) => fake.getDocFromServer(ref),
    getDoc: (ref: { path: string }) => fake.getDocFromServer(ref),
    setDoc: (ref: { path: string }, data: Doc, opts?: { mergeFields?: unknown[] }) => fake.setDoc(ref, data, opts),
    deleteField: () => fake.deleteField(),
    FieldPath: FakeFieldPath,
    collection: vi.fn(), getDocs: vi.fn(), getDocsFromServer: vi.fn(), deleteDoc: vi.fn(), onSnapshot: vi.fn(),
    query: vi.fn(), where: vi.fn(), writeBatch: vi.fn(), initializeFirestore: vi.fn(), memoryLocalCache: vi.fn(),
    terminate: vi.fn(async () => {}),
  }
}

export const configMock = () => ({
  db: { fake: true }, auth: null, app: null, functionsInstance: null, isFirebaseAvailable: true,
  replaceFirestore: async () => {},
})

// ── Firebase Auth's `signOut` (FX1): the ONE fake every account and provider test uses ─────────────────────────────

/**
 * The order between a `signOut` promise and the auth listener's `null`:
 * - `'sdk'` (the default, every test but one): the listener gets the null BEFORE the promise settles, as the SDK does.
 *   firebase 12.12.1 (`@firebase/auth` 1.13.0, `node_modules/@firebase/auth/dist/esm/index-568d0403.js:2890-2893`):
 *   `signOut` → `_updateCurrentUser(null)` → `this.queue(async () => { await this.directlySetCurrentUser(user);
 *   this.notifyAuthListeners() })`, and the promise settles after that queued action; `notifyAuthListeners` (`:3076-3086`)
 *   calls `authStateSubscription.next`, whose observer `@firebase/util` 1.15.0 calls a microtask later
 *   (`dist/index.esm.js:1744-1748`, `this.task.then(...)`). This fake then lets a whole task pass before it settles,
 *   so everything the page does on that null has run first: never a weaker order than the SDK's.
 * - `'after-resolve'`: the opposite, the null a task after the promise settled. Kept for ONE case, so both orders are
 *   shown safe.
 *
 * `delayMs` is the round trip before either. `at` sees the two moments: `'notify'` just before the listener is called
 * (what the page holds when Firebase tells it), `'resolve'` just before the promise settles.
 */
export type SignOutOrder = 'sdk' | 'after-resolve'
export type SignOutMoment = 'notify' | 'resolve'

export function fakeSignOut(
  listener: () => ((u: unknown) => unknown) | null | undefined,
  opts: { order?: SignOutOrder; delayMs?: number; at?: (moment: SignOutMoment) => void } = {},
): () => Promise<void> {
  const nextTask = () => new Promise<void>((r) => setTimeout(r, 0))
  return async () => {
    if (opts.delayMs) await new Promise<void>((r) => setTimeout(r, opts.delayMs))
    if (opts.order === 'after-resolve') {
      setTimeout(() => {
        opts.at?.('notify')
        void listener()?.(null)
      }, 0)
      opts.at?.('resolve')
      return
    }
    await Promise.resolve() // the auth instance's queue: `directlySetCurrentUser`
    await Promise.resolve() // the observer, a microtask after `notifyAuthListeners`
    opts.at?.('notify')
    void listener()?.(null)
    await nextTask() // the page's handling of the null runs before the promise settles
    opts.at?.('resolve')
  }
}

// ── Synthetic data ───────────────────────────────────────────────────────────────────────────────────────────────

export function project(id: string, name: string, extra: Partial<Project> = {}): Project {
  return { id, name, unitOfMeasure: 'points', createdAt: '2026-11-01T10:00:00.000Z', updatedAt: '2026-11-02T10:00:00.000Z', ...extra }
}

export function sprint(id: string, projectId: string, extra: Partial<Sprint> = {}): Sprint {
  return {
    id, projectId, sprintNumber: 1, sprintStartDate: '2026-11-02', sprintFinishDate: '2026-11-13', doneValue: 8,
    includedInForecast: true, createdAt: '2026-11-13T10:00:00.000Z', updatedAt: '2026-11-13T10:00:00.000Z', ...extra,
  }
}

/** Writes this browser's own store (`spert-data`), as the persisted project store does. */
export function seedBrowser(projects: Project[], sprints: Sprint[] = [], originRef = 'origin-1'): void {
  localStorage.setItem('spert-data', JSON.stringify({
    state: { projects, sprints, _originRef: originRef, _changeLog: [{ t: 1, op: 'add', entity: 'project', id: projects[0]?.id }], cloudAccountId: '' },
    version: 0,
  }))
}

export function browserProjects(): Project[] {
  return (JSON.parse(localStorage.getItem('spert-data') ?? '{"state":{"projects":[]}}') as { state: { projects: Project[] } }).state.projects
}

export function seedBrowserSettings(state: Record<string, unknown>): void {
  localStorage.setItem('spert-settings', JSON.stringify({ state, version: 0 }))
}

/** Every localStorage key, for the record checks. */
export function lsEntries(prefix: string): [string, unknown][] {
  const out: [string, unknown][] = []
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i)!
    if (k.startsWith(prefix)) out.push([k, JSON.parse(localStorage.getItem(k)!)])
  }
  return out
}
