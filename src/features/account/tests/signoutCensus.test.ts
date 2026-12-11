// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// FX1's census of Firebase `signOut` (ACCOUNT-CONTRACT §8 step 5): Firebase calls the auth listener with `null` before
// `signOut` resolves, so nothing after the call may touch a store. The app calls it at exactly two sites, and the
// shared steps reset memory BEFORE theirs and do nothing after it. A new call site fails here until it is reviewed.
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

const SRC = join(import.meta.dirname, '..', '..', '..')
const files = (d: string): string[] => readdirSync(d).flatMap((n) => {
  const p = join(d, n)
  return statSync(p).isDirectory() ? files(p) : [p]
})
const source = files(SRC).filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f) && !f.includes('__fakes__'))
const rel = (f: string) => relative(SRC, f).split('\\').join('/')
const read = (r: string) => readFileSync(join(SRC, r), 'utf8')

/** Every call of Firebase `signOut`: an import of it from `firebase/auth` (under any name), then each call of that name. */
function calls(): string[] {
  const out: string[] = []
  for (const f of source) {
    const text = readFileSync(f, 'utf8')
    for (const imp of text.matchAll(/import\s*\{([^}]*)\}\s*from\s*'firebase\/auth'/g)) {
      const spec = imp[1].split(',').map((s) => s.trim()).find((s) => /^signOut\b/.test(s))
      if (!spec) continue
      const name = spec.includes(' as ') ? spec.split(' as ')[1].trim() : 'signOut'
      const n = text.split(new RegExp(`\\b${name}\\(`)).length - 1
      for (let i = 0; i < n; i++) out.push(rel(f))
    }
  }
  return out.sort()
}

/** The other shapes a sign-out could take: the Auth instance's method, or a namespace import of the SDK. */
const otherShapes = () => source.filter((f) => /\.signOut\(|import\s*\*\s*as\s*\w+\s*from\s*'firebase\/auth'|import\('firebase\/auth'\)/.test(readFileSync(f, 'utf8'))).map(rel)

describe('Firebase signOut: every call site (FX1 census)', () => {
  it('two: the shared steps, and the provider ending a restore after "Continue without signing in"', () => {
    expect(calls()).toEqual(['features/account/lib/sessionSteps.ts', 'shared/providers/AuthProvider.tsx'])
    expect(otherShapes()).toEqual([])
  })

  it('the shared steps reset memory before it and do nothing after it but return (§8 step 5)', () => {
    const body = read('features/account/lib/sessionSteps.ts').split('export async function runSharedSteps')[1]
    const reset = body.indexOf('resetInMemory()')
    const call = body.indexOf('await firebaseSignOut(auth)')
    expect([reset > 0, call > reset]).toEqual([true, true])
    const after = body.slice(call).split('\n').slice(1).map((l) => l.trim()).filter(Boolean)
    expect(after).toEqual(['} catch (e) {', "console.error('[spert-account] sign-out failed:', e instanceof Error ? e.message : 'unknown')", '}', '}', 'return outcome', '}'])
  })

  it('the provider\'s call returns at once: the restore it ends never settled, so nothing of it is in memory', () => {
    const text = read('shared/providers/AuthProvider.tsx')
    expect(text).toMatch(/if \(auth\) await firebaseSignOut\(auth\)\n\s+return\n/)
  })

  it('CONTROL — the scan reads the tree and sees an aliased import (the shape both sites use)', () => {
    expect(source.length).toBeGreaterThan(150)
    expect(read('features/account/lib/sessionSteps.ts')).toMatch(/import \{ signOut as firebaseSignOut \} from 'firebase\/auth'/)
    expect(read('shared/firebase/auth.ts')).not.toMatch(/\bsignOut\b.*from 'firebase\/auth'|signOut as/)
  })
})
