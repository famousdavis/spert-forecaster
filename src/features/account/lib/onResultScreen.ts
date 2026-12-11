// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import type { UploadSource } from './records'
import { sessionGeneration } from './sessionEnd'

/**
 * The items this page is moving, or showing on its result screen (ACCOUNT-CONTRACT §7.1 K1, §7.4; FX2): from the
 * start of `moveItems` until the result screen's Close. A candidate listing run after the per-account phase writes no
 * record for them, so the person's choice at Close ("Keep a copy in this browser" or not) is what decides.
 *
 * Page memory only, and only for the session that started the move: a page that dies, or a session that ends, on the
 * result screen leaves its records for the next per-account phase to resolve.
 */

const held = new Map<string, number>()
const keyOf = (uid: string, src: UploadSource, id: string): string => `${uid}\n${src}:${id}`

export function holdOnPage(uid: string, items: readonly { src: UploadSource; id: string }[]): void {
  const gen = sessionGeneration()
  for (const { src, id } of items) held.set(keyOf(uid, src, id), gen)
}

export function releaseFromPage(uid: string, items: readonly { src: UploadSource; id: string }[]): void {
  for (const { src, id } of items) held.delete(keyOf(uid, src, id))
}

/** True while this page, in the current session, is moving the item or showing it on its result screen. */
export function isOnPage(uid: string, src: UploadSource, id: string): boolean {
  const gen = held.get(keyOf(uid, src, id))
  return gen !== undefined && gen === sessionGeneration()
}
