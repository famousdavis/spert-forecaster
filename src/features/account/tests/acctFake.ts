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

  /** The project rows the person can read, as the sync hands them over (raw documents by id). */
  function rows(): Map<string, Doc> {
    const out = new Map<string, Doc>()
    for (const [path, d] of store.docs) if (isProject(path) && readable(d)) out.set(path.slice(PROJECTS.length + 1), structuredClone(d))
    return out
  }

  return { ...store, state, getDocFromServer, setDoc, reset, rows }
}

export const fake = createRulesFake()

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
