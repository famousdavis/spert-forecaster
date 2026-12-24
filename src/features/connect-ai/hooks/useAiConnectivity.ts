// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

'use client'

// Read-only AI pairing for SPERT Forecaster.
//
// This is a port of the Story Map hook with roughly a third of it removed.
// Forecaster's connection WRITES NOTHING: there is no op-log listener, no
// drain loop, no null-product window recovery, no undo integration, and no op
// vocabulary — all of which exist in the sibling solely to make AI writes
// safe. What is left is a session document, a snapshot the AI reads, and a
// heartbeat.
//
// The session is created with consentWrite: false, and the MCP server refuses
// any write against such a session. Read Mode is the only consent toggle.

import { useCallback, useEffect, useRef, useState } from 'react'
import {
  doc, deleteDoc, onSnapshot, serverTimestamp, setDoc, updateDoc,
} from 'firebase/firestore'
import type { DocumentSnapshot, FirestoreError } from 'firebase/firestore'
import { db, isFirebaseAvailable } from '@/shared/firebase/config'
import { sanitizeForFirestore } from '@/shared/firebase/firestore-sanitize'
import { syncBus } from '@/shared/firebase/sync-bus'
import { APP_VERSION } from '@/shared/constants'
import { useProjectStore } from '@/shared/state/project-store'
import { useSettingsStore } from '@/shared/state/settings-store'
import { getViewedProject, resolveViewedProject, useViewedProject } from '@/shared/state/viewed-project'
import { useForecastResultsStore, selectRecordFor } from '@/shared/state/forecast-results-store'
import { readForecastInputSnapshot } from '@/shared/state/forecast-snapshot-source'
import { buildSnapshot } from '../lib/build-snapshot'
import {
  checkStoredSession, claimStoredSession, endRefusedSession, hasCreatedAt, pairingOf, recordCreatedSession,
  type ClaimedSession, type CreatedAt,
} from '../lib/ai-session-record'
import { holdSession, type LetGo } from '../lib/ai-session-lock'
import { endServerSession, isAiEndingNoted, retryPendingAiTeardown, runServerTeardown } from '../lib/ai-session-teardown'
import {
  AI_CONSENT_KEY, AI_CONSENT_VERSION, AI_SESSION_CREATED_KEY, AI_SESSION_ID_KEY,
  HEARTBEAT_INTERVAL_MS, SESSION_TTL_MS, SNAPSHOT_DEBOUNCE_MS, START_LIMIT_MS,
} from '../constants'

const SESSIONS_COL = 'anonymous_sessions'

/**
 * When an assistant last used this session's code: this browser's clock in ms;
 * 'unknown' when it was before this page load; null when no code was used.
 */
export type CodeUsed = number | 'unknown' | null

/**
 * How a start ended. 'starting': another start is running and still in its time
 * limit, so nothing failed. 'stopped': a sign-out or Disconnect overtook it.
 * 'elsewhere': another tab is starting a session or holds one this tab cannot join.
 */
export type StartOutcome = 'started' | 'failed' | 'starting' | 'stopped' | 'elsewhere'

export interface AiSessionState {
  sessionActive: boolean
  aiConnected: boolean
  consentRead: boolean
  sessionId: string | null
  codeUsed: CodeUsed
}

const NO_SESSION: AiSessionState = {
  sessionActive: false, aiConnected: false, consentRead: false, sessionId: null, codeUsed: null,
}

export interface UseAiConnectivityResult {
  sessionState: AiSessionState
  /** `onSlow` is called once, when the start has run for START_LIMIT_MS; the start goes on. */
  startSession: (consentRead: boolean, onSlow?: () => void) => Promise<StartOutcome>
  stopSession: () => Promise<void>
  changePermissions: (consentRead: boolean) => Promise<boolean>
}

const expiry = () => new Date(Date.now() + SESSION_TTL_MS)

/**
 * The Read Mode choice recorded in this browser. Anything but a readable record
 * at the current consent version that says yes is a no.
 */
function readStoredConsent(): boolean {
  try {
    const stored = JSON.parse(localStorage.getItem(AI_CONSENT_KEY) ?? 'null') as
      | { version?: unknown; read?: unknown }
      | null
    return stored?.version === AI_CONSENT_VERSION && stored.read === true
  } catch {
    return false
  }
}

/**
 * Write the recorded choice back to a session document that disagrees with it.
 * Off also deletes the copy left there; a failed delete is not retried until a
 * load finds the document on again, and the copy expires by itself.
 *
 * @returns True when Read Mode is chosen and the document now says so.
 */
async function restoreConsent(sessionId: string, chosen: boolean): Promise<boolean> {
  let restored = true
  try {
    await updateDoc(doc(db!, SESSIONS_COL, sessionId), { consentRead: chosen })
  } catch (err) {
    console.error('[AI] Failed to restore Read Mode:', err)
    restored = false
  }
  if (!chosen) await runServerTeardown(sessionId, false)
  return chosen && restored
}

/** What a start may do with the stored id, if there is one. 'failed': the server could not be read. */
async function claimStored(storedId: string | null): Promise<ClaimedSession | 'held' | 'failed' | null> {
  if (!storedId) return null
  try {
    return await claimStoredSession(storedId)
  } catch (err) {
    console.error('[AI] Session check failed:', err)
    return 'failed'
  }
}

/** Create a session document, and record it as this browser's own. */
async function createSession(
  sessionId: string, openProductId: string, consentRead: boolean,
): Promise<{ ok: false } | { ok: true; createdAt: CreatedAt | null }> {
  try {
    // EXACTLY ten keys. aiLastSeenAt is MCP-server-owned and must be
    // ABSENT: the create rule's hasOnly() rejects it.
    await setDoc(doc(db!, SESSIONS_COL, sessionId), {
      createdAt: serverTimestamp(),
      lastActiveAt: serverTimestamp(),
      expiresAt: expiry(),
      browserConnectedAt: serverTimestamp(),
      openProductId,
      // Create-fixed and never updated. The update allowlist excludes
      // it, so this value is the session's permanent write posture.
      consentWrite: false,
      consentRead,
      lastSeq: 0,
      appVersion: APP_VERSION,
      appId: 'forecaster',
    })
  } catch (err) {
    console.error('[AI] Session creation failed:', err)
    return { ok: false }
  }
  return { ok: true, createdAt: await recordCreatedSession(sessionId) }
}

export function useAiConnectivity(): UseAiConnectivityResult {
  const [sessionState, setSessionState] = useState<AiSessionState>(NO_SESSION)

  const activeSessionIdRef = useRef<string | null>(null)
  const sessionUnsubRef = useRef<(() => void) | null>(null)
  const heartbeatRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const snapshotTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const consentReadRef = useRef(false)
  const startInFlightRef = useRef<{ stops: number; slow: boolean } | null>(null)
  // Set while this tab holds the session it created (ai-session-lock.ts).
  const letGoRef = useRef<LetGo | null>(null)
  // The latest pairing seen on this session (`pairingOf`), kept only here.
  const pairingRef = useRef<string | null>(null)
  // Rises at every stopSession, so a start that was waiting on the network knows
  // it was overtaken by a sign-out or Disconnect.
  const stopsRef = useRef(0)
  // Suppresses a pending debounced snapshot write while Read Mode is being turned
  // off, so a timer that fires after the delete cannot re-create what consent just
  // withdrew. An ending needs no such mark: it clears the timer and the active id.
  const tearingDownRef = useRef(false)

  // The resolved viewed project, mirrored into a ref. Effect C's 30-second
  // timer MUST read this rather than a closure, or a timer scheduled before a
  // project switch pins the previous project id onto the session document.
  // Archive-aware (v0.50.0): the same project Sprint History and Forecast show.
  const viewedProject = useViewedProject()
  const viewedProjectRef = useRef(viewedProject)
  useEffect(() => { viewedProjectRef.current = viewedProject }, [viewedProject])
  useEffect(() => { consentReadRef.current = sessionState.consentRead }, [sessionState.consentRead])

  /** Other tabs may end this tab's session again. Resolves once the browser has released it. */
  const letGoOfSession = useCallback(async () => {
    const letGo = letGoRef.current
    letGoRef.current = null
    await letGo?.()
  }, [])

  const localTeardown = useCallback(() => {
    void letGoOfSession()
    sessionUnsubRef.current?.()
    sessionUnsubRef.current = null
    if (heartbeatRef.current) { clearInterval(heartbeatRef.current); heartbeatRef.current = null }
    if (snapshotTimerRef.current) { clearTimeout(snapshotTimerRef.current); snapshotTimerRef.current = null }
    activeSessionIdRef.current = null
  }, [letGoOfSession])

  /** The session an ending is about: this tab's, or else the stored one. */
  const currentSessionId = useCallback(
    () => activeSessionIdRef.current ?? localStorage.getItem(AI_SESSION_ID_KEY), [],
  )

  // ── Effect B: the snapshot ────────────────────────────────────────────────
  const writeSnapshot = useCallback(() => {
    if (!db || !activeSessionIdRef.current) return
    // Read Mode as chosen in THIS browser. The rules also refuse a snapshot
    // while the session document's consentRead is not true (and hold it to
    // `current`, its four fields and an expiry at most 8 days ahead), but they
    // read the document, which can still say on: the choice is recorded here
    // before the relay is told, and that write can fail. Without this line the
    // next digest change would then re-create the copy that turning Read Mode
    // off deleted, serving data the user has withdrawn consent for.
    if (!consentReadRef.current) return
    if (tearingDownRef.current) return

    const sessionId = activeSessionIdRef.current
    const projectState = useProjectStore.getState()
    const project = resolveViewedProject(projectState, useSettingsStore.getState().projectPrefs)
    if (!project) {
      deleteDoc(doc(db, SESSIONS_COL, sessionId, 'snapshot', 'current')).catch(() => {})
      return
    }
    const resultsState = useForecastResultsStore.getState()
    const body = buildSnapshot({
      project,
      allSprints: projectState.sprints,
      record: selectRecordFor(resultsState, project.id),
      view: resultsState.viewState[project.id],
      comparand: readForecastInputSnapshot(project),
      storedInputs: projectState.forecastInputs[project.id],
      isSimulatingProjectId: resultsState.isSimulating?.projectId ?? null,
      distributionsEnabled: useSettingsStore.getState().distributionsEnabled,
      capturedAt: new Date().toISOString(),
    })

    setDoc(doc(db, SESSIONS_COL, sessionId, 'snapshot', 'current'), {
      project: sanitizeForFirestore(body),
      updatedAt: serverTimestamp(),
      expiresAt: expiry(),
    }).catch((err) => console.error('[AI] Snapshot write failed:', err))
  }, [])

  const scheduleSnapshot = useCallback((immediate = false) => {
    if (snapshotTimerRef.current) clearTimeout(snapshotTimerRef.current)
    if (immediate) { writeSnapshot(); return }
    snapshotTimerRef.current = setTimeout(writeSnapshot, SNAPSHOT_DEBOUNCE_MS)
  }, [writeSnapshot])

  // A CONTENT digest, not object identity: firestoreDocToProject returns a
  // fresh object literal on every cloud delivery, so identity changes
  // constantly while nothing the AI reads has moved. milestones and
  // productivityAdjustments are digested EXPLICITLY rather than relying on
  // updatedAt, because not every mutating action bumps it. The whole lifted
  // view-state slice goes in as one blob — enumerating a subset is what kept
  // going stale.
  const record = useForecastResultsStore((s) => selectRecordFor(s, viewedProject?.id))
  const isSimulating = useForecastResultsStore((s) => s.isSimulating)
  const viewSlice = useForecastResultsStore((s) =>
    viewedProject ? s.viewState[viewedProject.id] : undefined
  )
  const sprints = useProjectStore((s) => s.sprints)
  const forecastInputs = useProjectStore((s) =>
    viewedProject ? s.forecastInputs[viewedProject.id] : undefined
  )
  const distributionsEnabled = useSettingsStore((s) => s.distributionsEnabled)
  const trialCount = useSettingsStore((s) => s.trialCount)

  const digest = JSON.stringify([
    viewedProject?.id ?? null,
    viewedProject?.updatedAt ?? null,
    viewedProject?.milestones ?? null,
    viewedProject?.productivityAdjustments ?? null,
    sprints.filter((s) => s.projectId === viewedProject?.id),
    forecastInputs ?? null,
    distributionsEnabled,
    trialCount,
    sessionState.consentRead,
    record?.runAt ?? null,
    viewSlice ?? null,
    isSimulating?.projectId ?? null,
  ])

  const prevProjectIdRef = useRef<string | undefined>(viewedProject?.id)
  const prevSimulatingRef = useRef<boolean>(false)

  useEffect(() => {
    if (!sessionState.sessionActive || !sessionState.consentRead) return
    const projectChanged = prevProjectIdRef.current !== viewedProject?.id
    prevProjectIdRef.current = viewedProject?.id
    // Bypass the debounce on a project switch, and on isSimulating's RISING
    // edge. Without the latter, results.status: "recomputing" is never
    // published at all: clicking Run changes no other digest input, so the AI
    // keeps reading the prior "fresh" body until the run completes.
    const nowSimulating = !!isSimulating
    const risingEdge = nowSimulating && !prevSimulatingRef.current
    prevSimulatingRef.current = nowSimulating
    scheduleSnapshot(projectChanged || risingEdge)
  }, [
    digest, sessionState.sessionActive, sessionState.consentRead,
    scheduleSnapshot, viewedProject?.id, isSimulating,
  ])

  // ── Effect A: the session document's open project ─────────────────────────
  // Written immediately, undebounced: it is one small field, and the AI uses
  // it to know which project it is talking about.
  useEffect(() => {
    if (!db || !activeSessionIdRef.current || !viewedProject?.id) return
    updateDoc(doc(db, SESSIONS_COL, activeSessionIdRef.current), {
      openProductId: viewedProject.id,
      lastActiveAt: serverTimestamp(),
    }).catch(() => {})
  }, [viewedProject?.id])

  // ── Effect C: the heartbeat ───────────────────────────────────────────────
  const startHeartbeat = useCallback((sessionId: string) => {
    if (heartbeatRef.current) clearInterval(heartbeatRef.current)
    const fire = async () => {
      // A heartbeat scheduled before a re-pair must not write to the previous
      // session.
      if (!db || activeSessionIdRef.current !== sessionId) return
      try {
        await updateDoc(doc(db, SESSIONS_COL, sessionId), {
          browserConnectedAt: serverTimestamp(),
          lastActiveAt: serverTimestamp(),
          expiresAt: expiry(),
          openProductId: viewedProjectRef.current?.id ?? null,
        })
      } catch (err: unknown) {
        const code = (err as { code?: string })?.code
        // Without this branch, a session deleted by TTL, by another tab, or by
        // teardown leaves a failing write every 30 seconds for the life of
        // the tab.
        if (code === 'not-found' || code === 'permission-denied') {
          if (heartbeatRef.current) clearInterval(heartbeatRef.current)
          heartbeatRef.current = null
          setSessionState((prev) => ({ ...prev, sessionActive: false, codeUsed: null }))
        }
        console.error('[AI] Heartbeat error:', err)
      }
    }
    fire()
    heartbeatRef.current = setInterval(fire, HEARTBEAT_INTERVAL_MS)
  }, [])

  // Browsers throttle background-tab intervals aggressively, so a returning
  // tab can be outside the server's 90-second window and read as disconnected
  // to the paired AI. This puts it back inside immediately.
  useEffect(() => {
    const onVisible = () => {
      if (document.hidden || !activeSessionIdRef.current || !db) return
      updateDoc(doc(db, SESSIONS_COL, activeSessionIdRef.current), {
        browserConnectedAt: serverTimestamp(),
        openProductId: viewedProjectRef.current?.id ?? null,
      }).catch(() => {})
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [])

  // ── Session document listener (drives the "AI connected" indicator) ───────
  // `createdAt` is the value recorded for this session, or null when the read
  // after the create failed: such a session has nothing to compare. `pairing` is the
  // latest one already on the session; a different one here is a code used just now.
  const subscribeSession = useCallback((
    sessionId: string, createdAt: CreatedAt | null, pairing: string | null,
  ) => {
    if (!db) return
    sessionUnsubRef.current?.()
    pairingRef.current = pairing
    const onNext = (snap: DocumentSnapshot) => {
      const d = snap.data()
      const replaced = !!d && !!createdAt && !hasCreatedAt(d, createdAt)
      if (!d || replaced) {
        localTeardown()
        setSessionState(NO_SESSION)
        if (replaced) void endRefusedSession(sessionId)
        return
      }
      const seen = (d.aiLastSeenAt as { toDate?: () => Date } | null)?.toDate?.()
      const latest = pairingOf(d)
      const usedNow = latest !== null && latest !== pairingRef.current
      if (usedNow) pairingRef.current = latest
      const now = Date.now()
      setSessionState((prev) => ({
        ...prev,
        aiConnected: !!seen && now - seen.getTime() < 90_000,
        codeUsed: usedNow ? now : prev.codeUsed,
      }))
    }
    const onError = (err: FirestoreError) => {
      console.error('[AI] Session listener error:', err)
      setSessionState((prev) => ({ ...prev, sessionActive: false, codeUsed: null }))
    }
    sessionUnsubRef.current = onSnapshot(doc(db, SESSIONS_COL, sessionId), onNext, onError)
  }, [localTeardown])

  // ── Teardown ──────────────────────────────────────────────────────────────
  // The server side lives in ../lib/ai-session-teardown (bounded + failure-aware,
  // reused by AiTeardownBanner's retry). Neither the snapshot delete nor
  // teardownAiSession needs the user to be signed in.

  /** Read Mode off: delete the snapshot only and keep the pairing. Bounded, so an unreachable backend cannot hang it. */
  const deleteCopy = useCallback(async (sessionId: string) => {
    tearingDownRef.current = true
    if (snapshotTimerRef.current) { clearTimeout(snapshotTimerRef.current); snapshotTimerRef.current = null }
    await runServerTeardown(sessionId, false)
    tearingDownRef.current = false
  }, [])

  // ── Start / resume ────────────────────────────────────────────────────────
  const startSession = useCallback(async (
    consentRead: boolean, onSlow?: () => void,
  ): Promise<StartOutcome> => {
    if (!db || !isFirebaseAvailable) return 'failed'
    const running = startInFlightRef.current
    if (running) {
      // Past its limit, or stopped but still waiting on the network: it blocks this
      // start, and the user has to hear so. Otherwise the press changes nothing.
      return running.slow || running.stops !== stopsRef.current ? 'failed' : 'starting'
    }
    const project = getViewedProject()
    if (!project) return 'failed'
    const stops = stopsRef.current
    const start = { stops, slow: false }
    startInFlightRef.current = start
    const failed = (): StartOutcome => {
      void letGoOfSession()
      return stopsRef.current === stops ? 'failed' : 'stopped'
    }
    const limit = setTimeout(() => {
      if (stopsRef.current !== stops) return
      start.slow = true
      onSlow?.()
    }, START_LIMIT_MS)
    try {
      // Still held here only when this tab's own session died: it must not be
      // taken for another tab's.
      await letGoOfSession()
      const storedId = localStorage.getItem(AI_SESSION_ID_KEY)
      const claimed = await claimStored(storedId)
      if (stopsRef.current !== stops) return 'stopped'
      if (claimed === 'failed') return 'failed'
      if (claimed === 'held') return 'elsewhere'
      let createdAt = claimed?.createdAt ?? null
      const pairing = claimed?.pairing ?? null
      const resuming = createdAt !== null
      const sessionId = storedId && resuming ? storedId : crypto.randomUUID()
      // Held before the id is stored, where another tab can find it.
      if (!resuming) letGoRef.current = await holdSession(sessionId)
      if (stopsRef.current !== stops) return failed()

      localStorage.setItem(AI_SESSION_ID_KEY, sessionId)
      localStorage.setItem(AI_CONSENT_KEY, JSON.stringify({
        version: AI_CONSENT_VERSION, date: new Date().toISOString(), read: consentRead,
      }))
      activeSessionIdRef.current = sessionId
      consentReadRef.current = consentRead

      if (resuming) {
        try {
          await updateDoc(doc(db, SESSIONS_COL, sessionId), {
            consentRead,
            openProductId: project.id,
            lastActiveAt: serverTimestamp(),
            browserConnectedAt: serverTimestamp(),
            expiresAt: expiry(),
          })
        } catch (err) {
          console.error('[AI] Resume failed:', err)
          activeSessionIdRef.current = null
          return failed()
        }
      } else {
        const created = await createSession(sessionId, project.id, consentRead)
        if (!created.ok) {
          activeSessionIdRef.current = null
          return failed()
        }
        createdAt = created.createdAt
      }

      if (stopsRef.current !== stops) {
        // Signed out or disconnected meanwhile. That teardown may have run before
        // the create landed, so end this session rather than carry on with it.
        await endServerSession(sessionId)
        return 'stopped'
      }

      subscribeSession(sessionId, createdAt, pairing)
      startHeartbeat(sessionId)
      setSessionState({
        sessionActive: true, aiConnected: false, consentRead, sessionId, codeUsed: pairing === null ? null : 'unknown',
      })
      if (consentRead) scheduleSnapshot(true)
      return 'started'
    } finally {
      clearTimeout(limit)
      startInFlightRef.current = null
    }
  }, [letGoOfSession, subscribeSession, startHeartbeat, scheduleSnapshot])

  // Sign-out and Disconnect. Everything up to the last line happens in the turn of
  // the call, before a sign-out replaces the Firestore instance: the session is
  // noted as ending, the server is asked, and this browser forgets the session. So
  // no later load or start carries on with it, whatever the server answers.
  const stopSession = useCallback(async () => {
    stopsRef.current += 1
    const sessionId = currentSessionId()
    localTeardown()
    tearingDownRef.current = false
    const ending = sessionId ? endServerSession(sessionId) : null
    // Where the note could not be stored, the id alone stays. With no creation
    // record it is never resumed, and the next load ends it.
    const idStays = sessionId !== null && !isAiEndingNoted(sessionId)
    if (!idStays) localStorage.removeItem(AI_SESSION_ID_KEY)
    localStorage.removeItem(AI_SESSION_CREATED_KEY)
    localStorage.removeItem(AI_CONSENT_KEY)
    setSessionState(NO_SESSION)
    const ended = await ending
    if (idStays && ended && localStorage.getItem(AI_SESSION_ID_KEY) === sessionId) {
      localStorage.removeItem(AI_SESSION_ID_KEY)
    }
  }, [currentSessionId, localTeardown])

  const changePermissions = useCallback(async (consentRead: boolean): Promise<boolean> => {
    const sessionId = activeSessionIdRef.current
    if (!db || !sessionId) return false
    const recordChoice = () => {
      consentReadRef.current = consentRead
      // No stored session: Disconnect or sign-out (here or in another tab) has
      // removed both keys meanwhile, and the choice must not come back alone.
      if (localStorage.getItem(AI_SESSION_ID_KEY) !== null) {
        localStorage.setItem(AI_CONSENT_KEY, JSON.stringify({
          version: AI_CONSENT_VERSION, date: new Date().toISOString(), read: consentRead,
        }))
      }
      setSessionState((s) => ({ ...s, consentRead }))
    }
    // Off is recorded here BEFORE the relay is told: resume follows this record,
    // so a page closed between the two must not bring Read Mode back. On is
    // recorded only once the relay has it.
    if (!consentRead) recordChoice()
    let updated = true
    try {
      await updateDoc(doc(db, SESSIONS_COL, sessionId), {
        consentRead, lastActiveAt: serverTimestamp(),
      })
    } catch (err) {
      console.error('[AI] Failed to update Read Mode:', err)
      if (consentRead) return false
      updated = false // still delete the copy below: the choice is off
    }
    if (consentRead) {
      recordChoice()
      scheduleSnapshot(true)
    } else {
      // Read Mode off deletes the snapshot but PRESERVES the session, the
      // pairing, and the heartbeat — gating the heartbeat on consentRead
      // would reproduce the very "browser looks disconnected" symptom it
      // exists to prevent.
      await deleteCopy(sessionId)
    }
    return updated
  }, [scheduleSnapshot, deleteCopy])

  // ── Sign-out and cloud→local: delete the snapshot ─────────────────────────
  useEffect(() => {
    const unsubscribe = syncBus.subscribe((event) => {
      if (event.type !== 'ai:session-teardown') return
      if (event.reason === 'signout') {
        // Call stopSession unconditionally — it reads the session id from
        // localStorage when none is active in memory, so a sign-out that races
        // resume-on-mount still ends the session (closes the early-return gap).
        const ending = currentSessionId()
        void stopSession()
        // And every session an earlier teardown could not end.
        void retryPendingAiTeardown(ending)
        return
      }
      // A storage-mode switch preserves the pairing; only the snapshot goes. This
      // still needs an in-memory session (it passes the id to deleteCopy).
      const sessionId = activeSessionIdRef.current
      if (!sessionId) return
      void deleteCopy(sessionId)
    })
    return unsubscribe
  }, [currentSessionId, stopSession, deleteCopy])

  // ── Resume on mount ───────────────────────────────────────────────────────
  useEffect(() => {
    if (!db || !isFirebaseAvailable) return
    const storedId = localStorage.getItem(AI_SESSION_ID_KEY)
    if (!storedId || activeSessionIdRef.current) return
    let cancelled = false
    void (async () => {
      try {
        const stored = await checkStoredSession(storedId)
        if (cancelled || stored.status === 'gone' || stored.status === 'held') return
        if (stored.status === 'refused') {
          await endRefusedSession(storedId)
          return
        }
        // From this browser's record, never from the document: the record is
        // what the user chose. Read after the await, so a sign-out or a new
        // choice made meanwhile counts.
        const chosen = readStoredConsent()
        const agrees = stored.data.consentRead === chosen
        activeSessionIdRef.current = storedId
        consentReadRef.current = chosen && agrees
        const pairing = pairingOf(stored.data)
        subscribeSession(storedId, stored.createdAt, pairing)
        startHeartbeat(storedId)
        setSessionState({
          sessionActive: true, aiConnected: false,
          consentRead: chosen && agrees, sessionId: storedId, codeUsed: pairing === null ? null : 'unknown',
        })
        if (agrees || !(await restoreConsent(storedId, chosen))) return
        // Chosen on, and the relay has it now. Only here does Read Mode come on,
        // so the first snapshot is never sent ahead of that write. Checked again
        // because the session may have ended, or the choice changed, meanwhile.
        if (cancelled || activeSessionIdRef.current !== storedId || !readStoredConsent()) return
        consentReadRef.current = true
        setSessionState((prev) => ({ ...prev, consentRead: true }))
      } catch {
        // A failed resume simply leaves the panel disconnected.
      }
    })()
    return () => { cancelled = true }
  }, [subscribeSession, startHeartbeat])

  useEffect(() => () => localTeardown(), [localTeardown])

  return { sessionState, startSession, stopSession, changePermissions }
}
