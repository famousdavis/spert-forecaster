// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { Fragment } from 'react'
import { LEGAL_URLS, type Segments as Segs } from '@/shared/lib/spert-account'

/**
 * The one renderer of the account module's segments (ACCOUNT-CONTRACT §13): text as text; every ® and ™ as the frame's
 * INLINE mark, `.sf-mark.sf-mark--inline` (stylesheet v5, D17), never the bare `.sf-mark`, which is the brand title's
 * raised mark; each legal link at the module's own address, in a new tab. `linkClassName` lets a dialog give its links
 * a colour that measures on its ground (a notice's links take the notice's colour from the stylesheet).
 */
export function Segments({ value, linkClassName }: { value: Segs; linkClassName?: string }) {
  return (
    <>
      {value.map((seg, i) => {
        if (typeof seg === 'string') return <Fragment key={i}>{seg}</Fragment>
        if ('mark' in seg) return <span key={i} className="sf-mark sf-mark--inline">{seg.mark}</span>
        return (
          <a key={i} href={LEGAL_URLS[seg.link]} target="_blank" rel="noopener noreferrer" className={linkClassName}>
            {seg.text}
          </a>
        )
      })}
    </>
  )
}
