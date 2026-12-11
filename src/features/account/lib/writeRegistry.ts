// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * The write registry (ACCOUNT-CONTRACT §8.1 K8; Story Map's `writeRegistry.ts`, ported). Every write the Firestore
 * driver hands to the SDK is reported here with its kind and its project. A sign-out by choice flushes it (≤ 5 s) and,
 * if anything failed or is still unsettled, asks before signing out; the projects with an unsettled write are held for
 * the account from the PAGE'S MEMORY (the project store), never from the SDK's cache (§8.1, M5).
 *
 * Kinds: `project` (an update), `create` (a project's first write, this browser's own create), `move` (the upload's
 * create: NEVER holdable, its upload record covers it, I7), `settings`, `prefs` (tile colour and archive), `delete`,
 * `other`. Only `project` and `create` can be held.
 *
 * What stays in the registry:
 * - an entry until it settles; one that resolves leaves at once;
 * - a FAILED entry until a later `project`/`create` write of the same project resolves (a later save sends the whole
 *   project, so it supersedes an earlier failed one), or until `reset()`. A failed settings, prefs, delete or move
 *   write is never superseded: nothing resends it.
 *
 * Writes still waiting out a debounce are not yet in the SDK: their owners register a flusher (sends them now, so the
 * flush counts them) and a peek (names them without sending, for a hold at a sign-out this page did not start).
 *
 * ⚠️ `reset()` at every session boundary, AFTER any hold and BEFORE the Firestore instance is replaced: a terminated
 * instance's write promise never settles, so an entry from the old session would otherwise stay unsettled for good.
 */

export type WriteKind = 'project' | 'create' | 'move' | 'settings' | 'prefs' | 'delete' | 'other'

export interface WriteEntry {
  kind: WriteKind
  projectId?: string
  promise: Promise<unknown>
  state: 'pending' | 'failed'
  error?: unknown
}

export interface FlushResult {
  settled: number
  failed: WriteEntry[]
  unsettled: WriteEntry[]
}

/** What waits out a debounce, unsent: the projects, and whether anything else (settings, prefs) waits too. */
export interface Waiting {
  projectIds: string[]
  other: boolean
}

let generation = 0
const entries = new Set<WriteEntry>()
const flushers = new Set<() => void>()
const peeks = new Set<() => Waiting>()

const HOLDABLE: ReadonlySet<WriteKind> = new Set<WriteKind>(['project', 'create'])
const isHoldable = (e: WriteEntry): boolean => HOLDABLE.has(e.kind) && typeof e.projectId === 'string'

/** Reports a write and returns the SAME promise: registering never changes what the caller sees. */
export function trackWrite<T>(meta: { kind: WriteKind; projectId?: string }, promise: Promise<T>): Promise<T> {
  const entry: WriteEntry = { ...meta, promise, state: 'pending' }
  const gen = generation
  entries.add(entry)
  promise.then(
    () => {
      if (gen !== generation) return
      entries.delete(entry)
      if (isHoldable(entry)) {
        for (const e of entries) {
          if (e.state === 'failed' && isHoldable(e) && e.projectId === entry.projectId) entries.delete(e)
        }
      }
    },
    (error: unknown) => {
      if (gen !== generation) return
      entry.state = 'failed'
      entry.error = error
    },
  )
  return promise
}

/** A debounce owner's flusher (sends its waiting writes now). Returns the unregister function. */
export function addFlusher(fn: () => void): () => void {
  flushers.add(fn)
  return () => { flushers.delete(fn) }
}

/** A debounce owner's peek (names its waiting writes without sending them). Returns the unregister function. */
export function addPendingPeek(fn: () => Waiting): () => void {
  peeks.add(fn)
  return () => { peeks.delete(fn) }
}

/** Everything still waiting out a debounce, unsent. Never throws. */
export function waiting(): Waiting {
  const ids = new Set<string>()
  let other = false
  for (const peek of peeks) {
    try {
      const w = peek()
      for (const id of w.projectIds) ids.add(id)
      other = other || w.other
    } catch {
      // a peek that throws names nothing
    }
  }
  return { projectIds: [...ids], other }
}

/** Every entry not yet resolved: pending and failed. */
export function outstanding(): WriteEntry[] {
  return [...entries]
}

/** The projects among `list` (and, if given, the waiting ones) that can be held: one id each. */
export function holdableIds(list: readonly WriteEntry[], wait?: Waiting): string[] {
  const ids = new Set<string>()
  for (const e of list) if (isHoldable(e)) ids.add(e.projectId as string)
  for (const id of wait?.projectIds ?? []) ids.add(id)
  return [...ids]
}

/** The entries among `list` that cannot be held (a delete, settings, prefs, a move, other): K8's lost writes. */
export function unholdable(list: readonly WriteEntry[]): WriteEntry[] {
  return list.filter((e) => !isHoldable(e))
}

/**
 * Flush (§8.1): run every flusher, then wait until every outstanding write settles or `timeoutMs` passes. Never
 * rejects.
 */
export async function flush(timeoutMs: number): Promise<FlushResult> {
  const started = Date.now()
  for (const f of flushers) {
    try {
      f()
    } catch (e) {
      console.error('[spert-account] a flusher threw', e)
    }
  }
  const pending = [...entries].filter((e) => e.state === 'pending')
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<void>((resolve) => { timer = setTimeout(resolve, timeoutMs) })
  await Promise.race([Promise.allSettled(pending.map((e) => e.promise)), timeout])
  clearTimeout(timer)
  // The settle handlers above run as microtasks queued before ours, so `entries` is current here.
  await Promise.resolve()
  const now = [...entries]
  const failed = now.filter((e) => e.state === 'failed')
  const unsettled = now.filter((e) => e.state === 'pending')
  const settled = pending.filter((e) => !entries.has(e)).length
  console.info(`[spert-account] flush settled in ${Date.now() - started} ms (${pending.length} writes, ${failed.length} failed)`)
  return { settled, failed, unsettled }
}

/** Forget every write: a session boundary. Writes still in flight settle unseen. */
export function reset(): void {
  generation++
  entries.clear()
  flushers.clear()
  peeks.clear()
}
