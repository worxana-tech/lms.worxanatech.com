'use client'

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'

export function LegacyHomeLinks() {
  const router = useRouter()
  useEffect(() => {
    const destinations = { '#practice': '/practice', '#catalogue': '/catalogue', '#paths': '/learning-paths' }
    const target = destinations[window.location.hash]
    if (target) router.replace(target + window.location.search)
  }, [router])
  return null
}
