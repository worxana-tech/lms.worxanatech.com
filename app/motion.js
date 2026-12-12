'use client'

import { useEffect, useRef, useState } from 'react'
import { LazyMotion, MotionConfig, animate, useReducedMotion } from 'motion/react'

// Motion's animation features load after the page is interactive, so they never delay the first paint.
const features = () => import('./motion-features').then(module => module.default)

export function MotionProvider({ children }) {
  return <LazyMotion features={features} strict>
    <MotionConfig reducedMotion="user" transition={{ type: 'spring', stiffness: 420, damping: 34, mass: .8 }}>
      {children}
    </MotionConfig>
  </LazyMotion>
}

// Counts up to a number when it first appears. The final value is in the HTML, so it reads correctly before scripts run.
export function CountUp({ value, duration = .9 }) {
  const ref = useRef(null)
  const reduce = useReducedMotion()
  useEffect(() => {
    const node = ref.current
    if (!node || reduce || !Number.isFinite(value) || value <= 0) return
    const controls = animate(0, value, {
      duration, ease: [.2, .7, .2, 1],
      onUpdate: latest => { node.textContent = Math.round(latest).toLocaleString('en-IN') },
    })
    return () => controls.stop()
  }, [value, duration, reduce])
  return <span ref={ref}>{Number.isFinite(value) ? value.toLocaleString('en-IN') : value}</span>
}

export function useCompactScreen(query = '(max-width: 900px)') {
  const [compact, setCompact] = useState(false)
  useEffect(() => {
    const media = window.matchMedia(query)
    const update = () => setCompact(media.matches)
    update()
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [query])
  return compact
}
