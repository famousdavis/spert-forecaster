// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// A real Firestore client on the Firestore EMULATOR (the deployed rules, read in place), one per synthetic user.
// From Rev-ACCT-FCPR-L's `probes/emu.ts`, trimmed. Used only by `*.emu.test.ts`, which skip unless
// `FX_EMULATOR_PORT` names the emulator's port. Synthetic data only; nothing here reaches a Google service.
import { initializeApp, type FirebaseApp } from 'firebase/app'
import { connectFirestoreEmulator, initializeFirestore, memoryLocalCache, type Firestore } from 'firebase/firestore'

export const EMULATOR_PORT = Number(process.env.FX_EMULATOR_PORT ?? '0')
export const PROJECT_ID = process.env.FX_EMULATOR_PROJECT ?? 'demo-acct-fx2'
const HOST = '127.0.0.1'

const clients = new Map<string, { app: FirebaseApp; db: Firestore }>()
let current: { app: FirebaseApp; db: Firestore } | null = null
let n = 0

/** The signed-in synthetic user: every Firestore call the code under test makes goes out as this uid. */
export function asUser(uid: string): Firestore {
  let c = clients.get(uid)
  if (!c) {
    const app = initializeApp({ projectId: PROJECT_ID, apiKey: 'fake' }, `emu-${uid}-${n++}`)
    const db = initializeFirestore(app, { localCache: memoryLocalCache() })
    connectFirestoreEmulator(db, HOST, EMULATOR_PORT, { mockUserToken: { sub: uid, user_id: uid } as never })
    c = { app, db }
    clients.set(uid, c)
  }
  current = c
  return c.db
}

/** The `@/shared/firebase/config` module the code under test sees. */
export const config = {
  get app() { return current?.app ?? null },
  get db() { return current?.db ?? null },
  auth: null, functionsInstance: null, isFirebaseAvailable: true,
  replaceFirestore: async () => {},
}

/** Deletes every document in the emulator's database. */
export async function clearEmulator(): Promise<void> {
  await fetch(`http://${HOST}:${EMULATOR_PORT}/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`, { method: 'DELETE' })
}

/** The ids of a collection's documents, read with rules bypassed (the emulator's owner token). */
export async function rawIds(col: string): Promise<string[]> {
  const r = await fetch(`http://${HOST}:${EMULATOR_PORT}/v1/projects/${PROJECT_ID}/databases/(default)/documents/${col}?pageSize=300`, {
    headers: { Authorization: 'Bearer owner' },
  })
  const j = (await r.json()) as { documents?: { name: string }[] }
  return (j.documents ?? []).map((d) => d.name.split('/').pop() ?? '')
}

/** A Storage for node. */
export class MemStorage implements Storage {
  private m = new Map<string, string>()
  get length() { return this.m.size }
  key(i: number) { return [...this.m.keys()][i] ?? null }
  getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null }
  setItem(k: string, v: string) { this.m.set(k, String(v)) }
  removeItem(k: string) { this.m.delete(k) }
  clear() { this.m.clear() }
}
