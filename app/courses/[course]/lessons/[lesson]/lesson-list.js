'use client'

import { useCallback, useState } from 'react'
import { Sheet } from '../../../../sheet'
import { Icon } from '../../../../icons'

// Bring the lesson you are on into the middle of the list when the sheet opens.
function showCurrent(list) {
  const row = list?.querySelector('[aria-current]')
  const body = list?.closest('.sheet-body')
  if (!row || !body) return
  body.scrollTop += row.getBoundingClientRect().top - body.getBoundingClientRect().top - (body.clientHeight - row.offsetHeight) / 2
}

// Phones and tablets: the same lesson list as the side column on a computer, opened from the bottom.
export function LessonListButton({ label, children }) {
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  return <div className="lesson-list-open">
    <button type="button" className="button secondary" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
      <Icon name="layers" />{label}</button>
    <Sheet open={open} onClose={close} title="Lessons" side="bottom">
      <div className="lesson-outline-list" ref={showCurrent}>{children}</div>
    </Sheet>
  </div>
}
