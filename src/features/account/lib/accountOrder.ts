// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { useProjectStore } from '@/shared/state/project-store'
import { currentAccountOrder } from './accountHeld'

/**
 * The account's project order on the shown list (ACCT26 D24 F6; BUILD-SPEC §7). Signed in, once the account's settings
 * have been read: the stored order first; the rows it does not name after them, in the order they have (the server's,
 * as the cloud view merges them); ids in it that are no longer rows are ignored here, and pruned by the next order
 * write, which writes the shown list. Nothing here writes the order: only the person's reorder and a ticked move do.
 */

/** `items` in `order`'s order, the ones it does not name after them as they were. Pure. */
export function orderedBy<T extends { id: string }>(items: readonly T[], order: readonly string[]): T[] {
  const pos = new Map<string, number>()
  order.forEach((id, i) => { if (!pos.has(id)) pos.set(id, i) })
  const named = items.filter((p) => pos.has(p.id)).sort((a, b) => pos.get(a.id)! - pos.get(b.id)!)
  return [...named, ...items.filter((p) => !pos.has(p.id))]
}

/** Puts the project store's list in the account's order, when there is one; a no-op when nothing moves. */
export function applyAccountOrder(): void {
  const order = currentAccountOrder()
  if (order === null) return
  const { projects } = useProjectStore.getState()
  const next = orderedBy(projects, order)
  if (next.some((p, i) => p !== projects[i])) useProjectStore.setState({ projects: next })
}
