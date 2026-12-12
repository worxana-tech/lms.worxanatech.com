'use client'

import { useRouter } from 'next/navigation'
import { useEffect } from 'react'

// Re-renders the page when a time-based state changes (for example the Join button opening),
// so a learner waiting on the page does not have to reload it.
export function RefreshAt({ at }) {
  const router = useRouter()
  useEffect(() => {
    const wait = at - Date.now()
    if (!(wait > 0) || wait > 12 * 3600000) return undefined
    const timer = setTimeout(() => router.refresh(), wait + 500)
    return () => clearTimeout(timer)
  }, [at, router])
  return null
}
