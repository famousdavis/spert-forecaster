// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

'use client'

import { usePathname } from 'next/navigation'
import { Analytics, type BeforeSendEvent } from '@vercel/analytics/next'

/**
 * Vercel Web Analytics (v0.55.0), as Privacy Policy 1.5 §2.8 describes it: a page address reaches Vercel with any
 * query string or project identifier removed, and no cookies.
 *
 * This app's addresses carry identifiers only in the query string: `?invite=<token>` (an invitation link) and
 * `?crosslink=storymap&xid=<exchange id>` (a hand-over from SPERT® Story Map). The tab travels in state, never in
 * the URL, and no route has a dynamic segment. So the query and the fragment are dropped, the two known paths are
 * kept, and every other path segment becomes `[id]`: an address this app does not know fails safe rather than leak.
 */

/** Every route the app has, as its path segments. A segment is kept only along one of these. */
const KNOWN_ROUTES: readonly (readonly string[])[] = [[], ['changelog']]

export const ID_PLACEHOLDER = '[id]'

/** The path with each segment off a known route replaced by `[id]`. */
export function redactPath(pathname: string): string {
  const segments = pathname.split('/').filter(Boolean)
  let candidates = KNOWN_ROUTES
  const kept = segments.map((segment, i) => {
    candidates = candidates.filter((route) => route[i] === segment)
    return candidates.length > 0 ? segment : ID_PLACEHOLDER
  })
  return '/' + kept.join('/')
}

/** True when the path is exactly one of the app's routes (a trailing slash aside). */
export function isKnownRoute(pathname: string): boolean {
  const segments = pathname.split('/').filter(Boolean)
  return KNOWN_ROUTES.some((route) => route.length === segments.length && route.every((s, i) => s === segments[i]))
}

/** The address with no query string, no fragment, and no identifier in its path. */
export function redactUrl(raw: string): string {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    // Not an absolute address: keep nothing of it that could be an identifier.
    return ID_PLACEHOLDER
  }
  url.search = ''
  url.hash = ''
  url.pathname = redactPath(url.pathname)
  return url.toString()
}

/** Applied to every event, page views and custom events alike. Never returns null, so every visit still counts. */
export function beforeSend(event: BeforeSendEvent): BeforeSendEvent {
  return { ...event, url: redactUrl(event.url) }
}

/**
 * Mounted once, by the root layout. On an address no route matches (the not-found page) it renders nothing: the
 * SDK also sends the route pattern (`dp`), which beforeSend cannot touch, and on an unmatched address that pattern
 * is the raw path.
 */
export function SiteAnalytics() {
  const pathname = usePathname()
  if (!isKnownRoute(pathname ?? '')) return null
  return <Analytics beforeSend={beforeSend} />
}
