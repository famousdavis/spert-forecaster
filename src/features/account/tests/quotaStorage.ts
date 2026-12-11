// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * A `Storage` with a quota, for FX14's tests. A write is refused (`QuotaExceededError`, as browsers throw it) when the
 * storage's total after it (every key and value, in UTF-16 code units, as Chrome counts them) would exceed `limit`; it
 * is never refused by key. Replacing a value counts the new value in place of the old one, so a smaller value always
 * fits. Every successful write is logged with a snapshot of the whole storage after it (a stop "after that step").
 */
export class QuotaStorage implements Storage {
  m = new Map<string, string>()
  limit = Infinity
  /** Keys of the successful writes, in order. */
  writes: string[] = []
  /** The whole storage after each successful write. */
  snaps: Map<string, string>[] = []
  /** The most storage ever used. */
  peak = 0
  /** Runs after each successful write (an open old tab writing in between). */
  onWrite: ((key: string) => void) | null = null
  /** A write it returns true for is accepted silently and stores nothing (a lying store: the read-back's case). */
  drop: ((key: string) => boolean) | null = null

  get length(): number { return this.m.size }
  key(i: number): string | null { return [...this.m.keys()][i] ?? null }
  getItem(k: string): string | null { return this.m.has(k) ? this.m.get(k)! : null }

  used(): number {
    let n = 0
    for (const [k, v] of this.m) n += k.length + v.length
    return n
  }

  setItem(k: string, v: string): void {
    const value = String(v)
    const old = this.m.get(k)
    const next = this.used() - (old === undefined ? 0 : k.length + old.length) + k.length + value.length
    if (next > this.limit) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError')
    if (this.drop?.(k)) return
    this.m.set(k, value)
    this.peak = Math.max(this.peak, next)
    this.writes.push(k)
    this.snaps.push(new Map(this.m))
    this.onWrite?.(k)
  }

  removeItem(k: string): void { this.m.delete(k) }

  clear(): void { this.m.clear() }

  /** Starts over from `contents`, unlimited, with empty logs. */
  load(contents: Map<string, string> | Record<string, string>): void {
    this.m = new Map(contents instanceof Map ? contents : Object.entries(contents))
    this.limit = Infinity
    this.writes = []
    this.snaps = []
    this.peak = this.used()
    this.onWrite = null
    this.drop = null
  }
}
