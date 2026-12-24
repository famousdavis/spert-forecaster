// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// The Connect AI session ends when the account's session does, with the REAL shared steps, the real Firestore and
// Functions clients, and the real replacement of the Firestore instance. Skipped unless `FX_EMULATOR_PORT` names a local
// Firestore emulator (started with the deployed rules). The server function is a small local HTTP server that deletes
// what the deployed one deletes. The same cases run in `npm test` on fakes: `useAiConnectivity.account-ends.test.tsx`.
// Synthetic data only; nothing here reaches a Google service.
import { createServer, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { vi, describe, it, expect, beforeAll, beforeEach, afterAll, afterEach } from 'vitest'

const H = vi.hoisted(() => {
  process.env.NEXT_PUBLIC_FIREBASE_API_KEY = 'fake'
  process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID = 'demo-fc-account-ends'
  return { pages: 0, functionsPort: 0, swaps: 0, signOuts: 0 }
})
// Each page load is an app of its own, as in a browser.
vi.mock('firebase/app', async (orig) => {
  const real = await orig<typeof import('firebase/app')>()
  return { ...real, getApps: () => [], initializeApp: (c: object) => real.initializeApp(c, `page-${++H.pages}`) }
})
vi.mock('firebase/firestore', async (orig) => {
  const real = await orig<typeof import('firebase/firestore')>()
  return {
    ...real,
    initializeFirestore: (app: never, settings: object) => {
      const db = real.initializeFirestore(app, settings)
      real.connectFirestoreEmulator(db, '127.0.0.1', Number(process.env.FX_EMULATOR_PORT))
      return db
    },
    terminate: (db: never) => { H.swaps++; return real.terminate(db) },
  }
})
vi.mock('firebase/functions', async (orig) => {
  const real = await orig<typeof import('firebase/functions')>()
  return {
    ...real,
    getFunctions: (app: never, region: string) => {
      const fns = real.getFunctions(app, region)
      real.connectFunctionsEmulator(fns, '127.0.0.1', H.functionsPort)
      return fns
    },
  }
})
vi.mock('firebase/auth', async (orig) => ({ ...(await orig<object>()), getAuth: () => ({}), signOut: async () => { H.signOuts++ } }))

import { act, cleanup, render } from '@testing-library/react'
import { clearEmulator, rawIds, setEmulatorProject } from '@/features/account/tests/emu/emu'
import type { UseAiConnectivityResult } from './useAiConnectivity'
import type { SharedStepOptions } from '@/features/account/lib/sessionSteps'

const PORT = process.env.FX_EMULATOR_PORT
const KEYS = { id: 'spert_forecaster_ai_session_id', record: 'spert_forecaster_ai_session_created', consent: 'spert_forecaster_ai_consent' }
const T = '2026-01-01T00:00:00.000Z'
const WARNING = 'Your AI assistant may still be connected.'

const ENDINGS: [string, Omit<SharedStepOptions, 'uid'>][] = [
  ['a sign-out by choice', { removeHint: true, byChoice: true, signOut: true }],
  ['a sign-out in another tab', { removeHint: true, byChoice: false, signOut: false }],
  ['the Terms changed', { removeHint: true, byChoice: false, signOut: true }],
  ['a change of person', { removeHint: false, byChoice: false, signOut: false }],
]

/** The server function: which ids it was asked to end, and whether it answers. */
const server = { http: null as Server | null, silent: false, asked: [] as string[], askedAt: 0, waiting: [] as ServerResponse[] }
async function erase(path: string) {
  await fetch(`http://127.0.0.1:${PORT}/v1/projects/${process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID}/databases/(default)/documents/${path}`, {
    method: 'DELETE', headers: { Authorization: 'Bearer owner' },
  })
}
function listen(): Promise<void> {
  server.http = createServer((req, res) => {
    let body = ''
    req.on('data', (c) => { body += String(c) })
    req.on('end', () => {
      if (!req.url?.endsWith('/teardownAiSession')) { res.writeHead(404).end(); return }
      const { sessionId } = (JSON.parse(body) as { data: { sessionId: string } }).data
      server.asked.push(sessionId)
      server.askedAt = performance.now()
      if (server.silent) { server.waiting.push(res); return }
      void (async () => {
        await erase(`anonymous_sessions/${sessionId}`)
        await erase(`anonymous_sessions/${sessionId}/snapshot/current`)
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ result: { status: 'ok' } }))
      })()
    })
  })
  return new Promise((resolve) => server.http!.listen(0, '127.0.0.1', () => {
    H.functionsPort = (server.http!.address() as AddressInfo).port
    resolve()
  }))
}

const wait = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)) })
/** Waits for `ok`, at most `ms`. */
async function until(ok: () => boolean | Promise<boolean>, ms: number): Promise<boolean> {
  for (const end = Date.now() + ms; Date.now() < end;) {
    if (await ok()) return true
    await wait(25)
  }
  return ok()
}
const setOnline = (value: boolean) => Object.defineProperty(navigator, 'onLine', { configurable: true, value })
/** The three things a later load would need to carry on with a session. */
const kept = () => Object.values(KEYS).filter((k) => localStorage.getItem(k) !== null)
const sessions = () => rawIds('anonymous_sessions')
const copies = (id: string) => rawIds(`anonymous_sessions/${id}/snapshot`)

/** A page load: new modules, a new Firebase app, the same browser storage. */
async function openPage(projectName: string) {
  vi.resetModules()
  const { useAiConnectivity } = await import('./useAiConnectivity')
  const { AiTeardownBanner } = await import('../components/AiTeardownBanner')
  const { runSharedSteps } = await import('@/features/account/lib/sessionSteps')
  const { useProjectStore } = await import('@/shared/state/project-store')
  useProjectStore.setState({
    projects: [{ id: 'p1', name: projectName, unitOfMeasure: 'points', sprintCadenceWeeks: 2 as const, firstSprintStartDate: '2026-01-05', createdAt: T, updatedAt: T }],
    sprints: [], viewingProjectId: 'p1', forecastInputs: {}, burnUpConfigs: {},
  })
  const ai: { current: UseAiConnectivityResult } = { current: null! }
  function Page() {
    ai.current = useAiConnectivity()
    return <AiTeardownBanner />
  }
  const view = render(<Page />)
  return { ai, runSharedSteps, warned: () => view.container.textContent!.includes(WARNING), close: () => view.unmount() }
}
async function connectedPage() {
  const page = await openPage('Before')
  await act(async () => { expect(await page.ai.current.startSession(true)).toBe('started') })
  const id = localStorage.getItem(KEYS.id)!
  expect(await until(async () => (await copies(id)).length === 1, 5000)).toBe(true)
  expect([await sessions(), kept().length]).toEqual([[id], 3])
  return { ...page, id }
}

describe.skipIf(!PORT)('the account\'s session ends: Connect AI, on the real clients', () => {
  beforeAll(async () => {
    setEmulatorProject('x')
    process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID = (await import('@/features/account/tests/emu/emu')).PROJECT_ID
    await listen()
  })
  afterAll(() => { server.http?.closeAllConnections(); server.http?.close() })
  beforeEach(async () => {
    Object.assign(server, { silent: false, asked: [], waiting: [] })
    Object.assign(H, { swaps: 0, signOuts: 0 })
    localStorage.clear()
    setOnline(true)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await clearEmulator()
  })
  afterEach(() => { cleanup(); setOnline(true); vi.restoreAllMocks() })

  it.each(ENDINGS)('%s: the server ends the session promptly, and this browser keeps nothing of it', async (name, opts) => {
    const page = await connectedPage()
    const from = performance.now()
    await act(async () => { await page.runSharedSteps({ uid: 'u1', ...opts }) })
    const steps = performance.now() - from
    expect([H.swaps, H.signOuts, kept()]).toEqual([1, opts.signOut ? 1 : 0, []])
    expect(await until(async () => (await sessions()).length === 0, 1000)).toBe(true)
    expect([server.asked, await copies(page.id), page.warned()]).toEqual([[page.id], [], false])
    const asked = server.askedAt - from
    console.info(`${name}: the server was asked after ${asked.toFixed(0)} ms; the shared steps took ${steps.toFixed(0)} ms`)
    expect(asked).toBeLessThan(1000)
  }, 20_000)

  it.each(ENDINGS)('%s, and the page closes at once: the next load ends the session and does not carry on with it', async (_n, opts) => {
    const page = await connectedPage()
    server.silent = true
    let steps!: Promise<unknown>
    act(() => { steps = page.runSharedSteps({ uid: 'u1', ...opts }) })
    const atClose = { ...localStorage } as Record<string, string>
    expect([kept(), atClose.spert_forecaster_ai_ending]).toEqual([[], page.id])
    page.close()
    await steps
    // A closed page's request is lost; here it still arrives, so let it, unanswered, before the next page asks.
    await until(() => server.asked.length === 1, 1000)
    localStorage.clear()
    for (const [k, v] of Object.entries(atClose)) localStorage.setItem(k, v)

    Object.assign(server, { silent: false, asked: [] })
    const next = await openPage('After')
    const carriedOn = await until(() => next.ai.current.sessionState.sessionActive, 1500)
    expect([carriedOn, kept()]).toEqual([false, []])
    expect([server.asked, await sessions(), await copies(page.id), next.warned()]).toEqual([[page.id], [], [], false])
  }, 20_000)

  it('offline: nothing is kept, the person is told, and it ends once online', async () => {
    const page = await connectedPage()
    setOnline(false)
    await act(async () => { await page.runSharedSteps({ uid: 'u1', ...ENDINGS[0][1] }) })
    expect([kept(), server.asked, page.warned()]).toEqual([[], [], true])
    setOnline(true)
    act(() => { window.dispatchEvent(new Event('online')) })
    expect(await until(async () => (await sessions()).length === 0 && !page.warned(), 3000)).toBe(true)
  }, 20_000)

  it('a server that never answers: nothing is kept from the start, and the person is told after the limit', async () => {
    const page = await connectedPage()
    server.silent = true
    await act(async () => { await page.runSharedSteps({ uid: 'u1', ...ENDINGS[0][1] }) })
    expect([kept(), await until(() => server.asked.length === 1, 1000), page.warned()]).toEqual([[], true, false])
    expect(await until(() => page.warned(), 10_500)).toBe(true)
    page.close()

    server.silent = false
    const next = await openPage('After')
    expect(await until(async () => (await sessions()).length === 0 && !next.warned(), 3000)).toBe(true)
    expect(next.ai.current.sessionState.sessionActive).toBe(false)
  }, 25_000)

  it('CONTROL — Disconnect, where the connection is not replaced', async () => {
    const page = await connectedPage()
    await act(async () => { await page.ai.current.stopSession() })
    expect([H.swaps, kept(), server.asked, await sessions(), await copies(page.id)]).toEqual([0, [], [page.id], [], []])
  }, 20_000)

  it('CONTROL — a reload with no ending carries on with the session', async () => {
    const page = await connectedPage()
    page.close()
    const next = await openPage('After')
    expect(await until(() => next.ai.current.sessionState.sessionActive, 3000)).toBe(true)
    expect([next.ai.current.sessionState.sessionId, server.asked]).toEqual([page.id, []])
  }, 20_000)
})
