// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useAuth } from '@/shared/providers/AuthProvider'
import { emptyAccountRows, latestAccountRows, subscribeAccountRows, type RowsEvent } from '../lib/accountRows'
import { setCandidates } from '../lib/candidates'
import { inviteTokenAtSettle } from '../lib/inviteToken'
import { listCandidates, type Listing, type PhaseResult } from '../lib/perAccount'
import { addDismissed } from '../lib/records'
import { signedInUid } from '../lib/session-store'
import { sessionGeneration } from '../lib/sessionEnd'
import { settleAccount } from '../lib/settle'
import { forgetTouched, touchedIds } from '../lib/touched'

/**
 * The per-account phase's place in the page, and the upload offer (ACCOUNT-CONTRACT §7.2; BUILD-SPEC §5, §6).
 *
 * - The phase runs once per session, when the settle's server read of the account's rows arrives (the sync publishes
 *   it, K7); never while that read has not succeeded (§9.4). Each later snapshot re-lists the candidates over the
 *   latest rows (C-07); a re-listing resolves no record, so a move's own snapshot never removes its browser copy
 *   before the result screen's Close (K1, FX2). A result for a session no longer current is ignored (one load slot).
 * - The offer opens by itself (§7.2): D10 when the phase says so; after an interactive sign-in only for projects
 *   created or edited in this page while signed out, and for held unsent changes; never while an invitation token
 *   waits (the claim result shows first). Kept legacy rows never open it by themselves (C-12).
 * - "Touched while signed out" is forgotten at the signed-in settle, once the offer has read it, as at every sign-out.
 * - The candidates line and the Account dialog read `setCandidates`.
 */

export interface UploadOfferState { open: boolean; d10: boolean; opening: number }

/** After an interactive sign-in: something touched here while signed out, or held unsent changes for this account. */
export function probablyTheirs(result: Listing, touched: ReadonlySet<string>): boolean {
  return result.candidates.some((c) => !c.dismissed && (c.src === 'unsent' || (c.src === 'local' && c.counted && touched.has(c.id))))
}

export function useUploadOffer() {
  const { user, status, interactiveSignIns, settledByRestoreWithHint } = useAuth()
  const uid = status === 'signedIn' && user ? user.uid : null
  const [offer, setOffer] = useState<UploadOfferState>({ open: false, d10: false, opening: 0 })
  const [listing, setListing] = useState<{ uid: string; listing: Listing } | null>(null)
  const phaseDoneRef = useRef<{ uid: string; gen: number } | null>(null)
  const handledInteractiveRef = useRef(0)
  const latest = useRef({ interactiveSignIns, settledByRestoreWithHint })
  useEffect(() => { latest.current = { interactiveSignIns, settledByRestoreWithHint } })

  const openOffer = useCallback((d10: boolean) => {
    setOffer((o) => ({ open: true, d10, opening: o.opening + 1 }))
  }, [])

  const relistRef = useRef<(forUid: string) => Promise<void>>(async () => {})

  const publish = useCallback((forUid: string, l: Listing) => {
    setListing({ uid: forUid, listing: l })
    setCandidates(l.candidates.length === 0 ? null : {
      counted: l.counted,
      listed: l.candidates.length,
      review: () => openOffer(false),
      dismiss: () => {
        addDismissed(forUid, l.candidates.filter((c) => c.counted).map((c) => c.key))
        void relistRef.current(forUid)
      },
    })
  }, [openOffer])

  /** A new listing over the latest rows; dropped when its session ended meanwhile. */
  const relist = useCallback(async (forUid: string) => {
    const gen = sessionGeneration()
    const again = await listCandidates(forUid, latestAccountRows(forUid) ?? emptyAccountRows())
    if (sessionGeneration() === gen && signedInUid() === forUid) publish(forUid, again)
  }, [publish])
  useEffect(() => { relistRef.current = relist }, [relist])

  const onRows = useCallback(async (e: RowsEvent) => {
    const gen = sessionGeneration()
    const forUid = signedInUid()
    if (!forUid || e.uid !== forUid) return
    const done = phaseDoneRef.current
    if (done?.uid === forUid && done.gen === gen) return relist(forUid)
    if (e.source !== 'load') return
    phaseDoneRef.current = { uid: forUid, gen }
    let result: PhaseResult
    try {
      ;({ result } = await settleAccount({
        uid: forUid, rows: e.rows, inviteTokenPresent: inviteTokenAtSettle(),
        settledByRestoreWithHint: latest.current.settledByRestoreWithHint,
      }))
    } catch (err) {
      console.error('[spert-account] the per-account phase failed:', err instanceof Error ? err.message : 'unknown')
      phaseDoneRef.current = null
      return
    }
    if (sessionGeneration() !== gen || signedInUid() !== forUid) return
    publish(forUid, result)
    const interactive = latest.current.interactiveSignIns > handledInteractiveRef.current
    handledInteractiveRef.current = latest.current.interactiveSignIns
    const auto = result.openOffer === 'd10' || (interactive && !inviteTokenAtSettle() && probablyTheirs(result, touchedIds()))
    // §7.2 (Story Map review -01): read once, at this settle; then forgotten, so it never opens the offer for anyone later.
    forgetTouched()
    if (auto) openOffer(result.openOffer === 'd10')
  }, [publish, relist, openOffer])

  useEffect(() => subscribeAccountRows((e) => { void onRows(e) }), [onRows])

  // Signed out, or another person: nothing of this account's offer stays.
  const [seenUid, setSeenUid] = useState<string | null>(uid)
  if (seenUid !== uid) {
    setSeenUid(uid)
    setOffer((o) => ({ ...o, open: false, d10: false }))
    setListing(null)
  }
  const prevUidRef = useRef<string | null | undefined>(undefined)
  useEffect(() => {
    // A new person (or none): the previous account's line goes. Not at mount: nothing of this page was shown yet.
    if (prevUidRef.current !== undefined && prevUidRef.current !== uid) setCandidates(null)
    prevUidRef.current = uid
    if (!uid) return
    // The rows may have arrived before this effect subscribed.
    const rows = latestAccountRows(uid)
    if (rows) void onRows({ uid, rows, source: 'load' })
  }, [uid, onRows])

  const closeOffer = useCallback(() => setOffer((o) => ({ ...o, open: false, d10: false })), [])

  return {
    uid,
    offer,
    candidates: listing && listing.uid === uid ? listing.listing.candidates : [],
    closeOffer,
    relist,
  }
}
