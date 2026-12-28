'use client'

import { useEffect, useState } from 'react'
import { LazyMotion, MotionConfig } from 'motion/react'

// Motion's animation features load after the page is interactive, so they never delay the first paint.
const features = () => import('./motion-features').then(module => module.default)

export function MotionProvider({ children }) {
  return <LazyMotion features={features} strict>
    <MotionConfig reducedMotion="user" transition={{ type: 'spring', stiffness: 420, damping: 34, mass: .8 }}>
      {children}
    </MotionConfig>
  </LazyMotion>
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
