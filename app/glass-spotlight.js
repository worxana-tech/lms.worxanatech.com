'use client'

import { useEffect } from 'react'

const selector = '.training-card, .path-card, .feature'

// Moves a soft highlight across glass cards under the pointer. Purely visual.
export function GlassSpotlight() {
  useEffect(() => {
    if (!window.matchMedia('(hover: hover) and (prefers-reduced-motion: no-preference)').matches) return
    let frame = 0
    const move = event => {
      const card = event.target instanceof Element ? event.target.closest(selector) : null
      if (!card) return
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const box = card.getBoundingClientRect()
        card.style.setProperty('--mx', `${event.clientX - box.left}px`)
        card.style.setProperty('--my', `${event.clientY - box.top}px`)
      })
    }
    document.addEventListener('pointermove', move, { passive: true })
    return () => { cancelAnimationFrame(frame); document.removeEventListener('pointermove', move) }
  }, [])
  return null
}
