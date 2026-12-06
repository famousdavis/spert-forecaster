// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { render } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/*
 * Through the REAL `@vercel/analytics/next` (not mocked here): the SDK computes its own route pattern (`dp`) and path
 * from `usePathname()` and `useParams()`, and `beforeSend` never sees them. On an address with no dynamic segment to
 * match, the SDK's own route is the raw path, so the wrapper passes both, redacted. This mounts the wrapper at
 * unknown, ID-bearing addresses and reads the page view the SDK queues on `window.vaq`: its route and path must be the
 * redacted ones. Must-fail control: with the raw pathname passed instead, the three ID-bearing cases go red.
 */

const ID = 'Xk3pQ9wLm2Rt7Yv1Zb8N'
const nav = vi.hoisted(() => ({ pathname: '/' }))
// The wrapper's hooks. The SDK is loaded from node_modules unmocked, so its own `useRoute()` sees no router here and
// queues nothing by itself: a page view on `vaq` can only come from the route and path the wrapper passes.
vi.mock('next/navigation', () => ({
  usePathname: () => nav.pathname,
  useParams: () => ({}),
  useSearchParams: () => new URLSearchParams('invite=abc123'),
}))

import { SiteAnalytics } from './SiteAnalytics'

type Queued = [string, unknown?]

function queuedPageviews(): unknown[] {
  const queue = (window as unknown as { vaq?: Queued[] }).vaq ?? []
  return queue.filter(([name]) => name === 'pageview').map(([, props]) => props)
}

describe('SiteAnalytics through the real SDK', () => {
  beforeEach(() => {
    const w = window as unknown as { va?: unknown; vaq?: unknown }
    delete w.va
    delete w.vaq
    document.head.querySelectorAll('script').forEach((s) => s.remove())
  })

  it.each([
    [`/${ID}`, '/[id]'],
    [`/projects/${ID}/sprints`, '/[id]/[id]/[id]'],
    [`/changelog/${ID}`, '/changelog/[id]'],
    ['/changelog', '/changelog'],
    ['/', '/'],
  ])('a page view at %s is queued with route and path %s', (pathname, expected) => {
    nav.pathname = pathname
    render(<SiteAnalytics />)
    expect(queuedPageviews()).toEqual([{ route: expected, path: expected }])
    expect(JSON.stringify((window as unknown as { vaq?: unknown }).vaq)).not.toContain(ID)
  })
})
