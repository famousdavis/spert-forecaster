// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { doc, getDocFromServer } from 'firebase/firestore'
import { db } from '@/shared/firebase/config'
import { COLLECTIONS } from '@/shared/firebase/types'
import { useSettingsStore } from '@/shared/state/settings-store'
import { DISTRIBUTION_TYPES, type DistributionType } from '@/shared/types/burn-up'
import { PROJECT_COLORS, isUnsafePrefKey, sanitizeProjectPrefs, type ProjectColor, type ProjectPref, type ProjectPrefs } from '@/shared/lib/project-prefs'
import { ATTRIBUTION_FIELDS, FILLABLE, isStrings } from './accountSettings'
import { forgetAccountHeld, setAccountOrder, useAccountHeld } from './accountHeld'
import { applyAccountOrder } from './accountOrder'
import { signedInUid } from './session-store'
import { SESSION_ENDED, untilSessionEnds } from './sessionEnd'

/**
 * The account's settings read (ACCT26 BUILD-SPEC §7; ACCOUNT-CONTRACT §3.1, I12): `getDocFromServer`, once per account
 * per session, run by `useAccountSettingsRead` in its own effect. It shows the account's values: each field the
 * document holds in a usable shape, else that field's default; no document, every default. Never the browser's values
 * (I12). Only a successful read makes the account-held settings editable (`accountHeld.ts`).
 *
 * The two writes the app makes to the settings document on the person's behalf (W-Q2's fill at the first settle, and a
 * ticked move's fills, colour and order) are applied to what is shown too (`noteAccountSettingsWritten`): at once when
 * the read has happened, else after it, as the read may have been answered before the write landed. A fill only ever
 * fills what the account lacked, so it is shown only where the page still shows the empty value or the default.
 */

type Doc = Record<string, unknown>

const isObj = (v: unknown): v is Doc => typeof v === 'object' && v !== null && !Array.isArray(v)
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)
const defaults = (): Doc => useSettingsStore.getInitialState() as unknown as Doc

/** What the settings store shows for this account's document (`{}` when it has none). Pure but for the defaults. */
export function accountValues(fresh: Doc): Doc {
  const d = defaults()
  const out: Doc = {}
  for (const [field, valid] of Object.entries(FILLABLE)) out[field] = structuredClone(valid(fresh[field]) ? fresh[field] : d[field])
  const dist = Array.isArray(fresh.distributionsEnabled)
    ? fresh.distributionsEnabled.filter((v): v is DistributionType => DISTRIBUTION_TYPES.includes(v as DistributionType))
    : []
  out.distributionsEnabled = dist.length > 0 ? dist : structuredClone(d.distributionsEnabled)
  for (const field of ATTRIBUTION_FIELDS) out[field] = typeof fresh[field] === 'string' ? fresh[field] : ''
  out.projectPrefs = sanitizeProjectPrefs(fresh.projectPrefs)
  return out
}

// Writes made before this session's read: shown once it has happened.
const queued = new Map<string, Doc[]>()

/** A written settings payload's colour and archive entries, as the store keeps them. */
function writtenPrefs(raw: unknown): [string, ProjectPref][] {
  if (!isObj(raw)) return []
  const out: [string, ProjectPref][] = []
  for (const [id, entry] of Object.entries(raw)) {
    if (isUnsafePrefKey(id) || !isObj(entry)) continue
    const pref: ProjectPref = {}
    if (PROJECT_COLORS.includes(entry.color as ProjectColor)) pref.color = entry.color as ProjectColor
    if (entry.archived === true) pref.archived = true
    if (pref.color || pref.archived) out.push([id, pref])
  }
  return out
}

function applyWritten(payload: Doc): void {
  const shown = useSettingsStore.getState() as unknown as Doc
  const d = defaults()
  const patch: Doc = {}
  for (const field of ATTRIBUTION_FIELDS) {
    if (typeof payload[field] === 'string' && shown[field] === '') patch[field] = payload[field]
  }
  for (const field of Object.keys(FILLABLE)) {
    if (field in payload && same(shown[field], d[field])) patch[field] = structuredClone(payload[field])
  }
  const prefs = writtenPrefs(payload.projectPrefs)
  if (prefs.length > 0) patch.projectPrefs = { ...(shown.projectPrefs as ProjectPrefs), ...Object.fromEntries(prefs) }
  if (Object.keys(patch).length > 0) useSettingsStore.setState(patch)
  if (isStrings(payload.projectOrder)) {
    setAccountOrder([...payload.projectOrder])
    applyAccountOrder()
  }
}

/** A settings write of this account landed (W-Q2's fill, a ticked move): shown now, or after the read. */
export function noteAccountSettingsWritten(uid: string, payload: Doc): void {
  if (signedInUid() !== uid) return
  if (useAccountHeld.getState().readFor === uid) return applyWritten(payload)
  queued.set(uid, [...(queued.get(uid) ?? []), payload])
}

/**
 * Reads this account's settings from the server and shows them. `'stale'` when the session ended or moved on meanwhile
 * (nothing is applied); throws when the read fails (the caller retries; nothing shown is cleared).
 */
export async function readAccountSettings(uid: string, end: Promise<void>): Promise<'read' | 'stale'> {
  if (!db) throw Object.assign(new Error('Firestore not available'), { code: 'unavailable' })
  const snap = await untilSessionEnds(getDocFromServer(doc(db, COLLECTIONS.settings, uid)), end)
  if (snap === SESSION_ENDED || signedInUid() !== uid) return 'stale'
  if (useAccountHeld.getState().readFor === uid) return 'read'
  const fresh: Doc = snap.exists() ? (snap.data() as Doc) : {}
  const values = accountValues(fresh)
  useSettingsStore.getState().replaceSettingsFromCloud(values as never)
  useAccountHeld.setState({ readFor: uid, projectOrder: isStrings(fresh.projectOrder) ? [...fresh.projectOrder] : null })
  for (const payload of queued.get(uid) ?? []) applyWritten(payload)
  queued.delete(uid)
  applyAccountOrder()
  return 'read'
}

/** Every session end and every new session: nothing read, nothing queued. */
export function forgetAccountSettings(): void {
  queued.clear()
  forgetAccountHeld()
}
