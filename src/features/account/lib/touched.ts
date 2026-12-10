// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * The browser projects created or edited in THIS page while signed out (ACCOUNT-CONTRACT §7.2): after an interactive
 * sign-in the upload offer opens by itself only for these and for projects held for the account, so other people's
 * leftovers on a shared computer never open it. Page memory only: a reload forgets it, and so does every sign-out and
 * every signed-in settle (`forgetTouched`). The AuthProvider reports every project write made while signed out.
 */
const touched = new Set<string>()

export function markTouched(projectId: string): void {
  touched.add(projectId)
}

export function touchedIds(): ReadonlySet<string> {
  return touched
}

/** Forgotten at every sign-out, of every kind, and at every signed-in settle (§7.2). */
export function forgetTouched(): void {
  touched.clear()
}
