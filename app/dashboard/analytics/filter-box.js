'use client'

import { useState } from 'react'

// One row on a laptop. On a phone, a button that says how many filters are on opens it.
export function FilterBox({ on, children }) {
  const [open, setOpen] = useState(false)
  return <div className="analytics-filter-box" data-open={open}>
    <button type="button" className="button secondary" aria-expanded={open} aria-controls="analytics-filters" onClick={() => setOpen(!open)}>
      Filters{on > 0 && ` · ${on} on`}</button>
    <div id="analytics-filters">{children}</div>
  </div>
}
