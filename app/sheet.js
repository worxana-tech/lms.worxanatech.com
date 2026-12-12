'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, m, useDragControls } from 'motion/react'
import { Icon } from './icons'
import { useCompactScreen } from './motion'

// An iOS-style sheet: slides up from the bottom on phones (drag down to close) and in from the right on larger screens.
export function Sheet({ open, onClose, title, children, side = 'auto', className = '' }) {
  const compact = useCompactScreen()
  const fromBottom = side === 'bottom' || (side === 'auto' && compact)
  const panel = useRef(null)
  const titleId = useId()
  const drag = useDragControls()
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])

  useEffect(() => {
    if (!open) return
    const opener = document.activeElement
    const keydown = event => {
      if (event.key === 'Escape') { event.preventDefault(); onClose() }
      if (event.key !== 'Tab' || !panel.current) return
      const focusable = panel.current.querySelectorAll('a[href], button:not([disabled]), input, select, textarea, [tabindex]:not([tabindex="-1"])')
      if (!focusable.length) return
      const first = focusable[0], last = focusable[focusable.length - 1]
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus() }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
    }
    document.addEventListener('keydown', keydown)
    document.documentElement.classList.add('sheet-open')
    const frame = requestAnimationFrame(() => panel.current?.focus())
    return () => {
      cancelAnimationFrame(frame)
      document.removeEventListener('keydown', keydown)
      document.documentElement.classList.remove('sheet-open')
      if (opener instanceof HTMLElement) opener.focus()
    }
  }, [open, onClose])

  if (!mounted) return null
  const offscreen = fromBottom ? { y: '105%' } : { x: '105%' }
  return createPortal(<AnimatePresence>
    {open && <div className="sheet-layer" key="sheet">
      <m.div className="sheet-backdrop" onClick={onClose} aria-hidden="true"
        initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: .22 }} />
      <m.section ref={panel} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}
        className={`sheet ${fromBottom ? 'sheet-bottom' : 'sheet-side'} ${className}`}
        initial={offscreen} animate={{ x: 0, y: 0 }} exit={offscreen}
        transition={{ type: 'spring', stiffness: 380, damping: 38, mass: .9 }}
        drag={fromBottom ? 'y' : false} dragControls={drag} dragListener={false} dragConstraints={{ top: 0, bottom: 0 }} dragElastic={{ top: 0, bottom: .6 }}
        onDragEnd={(_, info) => { if (info.offset.y > 110 || info.velocity.y > 600) onClose() }}>
        {fromBottom && <span className="sheet-grabber" aria-hidden="true" onPointerDown={event => drag.start(event)} />}
        <header className="sheet-header" onPointerDown={event => { if (fromBottom && !event.target.closest('button')) drag.start(event) }}>
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="sheet-close" onClick={onClose} aria-label="Close"><Icon name="close" /></button>
        </header>
        <div className="sheet-body">{children}</div>
      </m.section>
    </div>}
  </AnimatePresence>, document.body)
}
