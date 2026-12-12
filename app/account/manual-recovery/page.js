'use client'

import { useBrand } from '../../brand-context'

import { useEffect, useRef, useState } from 'react'
import { redeemRecoveryToken } from './actions'

export default function ManualRecoveryPage() {
  const brand = useBrand()
  const [error, setError] = useState(false)
  const started = useRef(false)
  useEffect(() => {
    if (started.current) return
    started.current = true
    const token = window.location.hash.slice(1)
    window.history.replaceState(null, '', window.location.pathname)
    if (!/^(?:[0-9a-f]{56}|[0-9a-f]{64})$/i.test(token)) {
      setError(true)
      return
    }
    redeemRecoveryToken(token).catch(() => setError(true))
  }, [])
  return <main id="main" className="shell"><section className="panel">
    <h1>Reset your password</h1>
    {error ? <p>This reset link is invalid or expired. Contact {brand.short} for a new link.</p> : <p>Checking your reset link…</p>}
  </section></main>
}
