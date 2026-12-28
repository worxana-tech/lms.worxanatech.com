'use client'

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'

const home = { '#practice': '/practice', '#catalogue': '/catalogue', '#paths': '/learning-paths' }

// Old links that ended in a #section open the page or tab that now holds it.
export function LegacyHomeLinks({ destinations = home }) {
  const router = useRouter()
  useEffect(() => {
    const follow = () => {
      const target = destinations[window.location.hash]
      if (target) router.replace(target.includes('?') ? target : target + window.location.search)
    }
    follow()
    window.addEventListener('hashchange', follow)
    return () => window.removeEventListener('hashchange', follow)
  }, [router, destinations])
  return null
}
