'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { AnimatePresence, m } from 'motion/react'
import { Icon } from '../icons'

const STORAGE_KEY = 'worxana:seen-certificates'
const RECENT = 14 * 86400000

// Pops a badge the first time a learner sees a certificate issued in the last two weeks.
export function CertificateCelebration({ certificates }) {
  const [fresh, setFresh] = useState(null)
  useEffect(() => {
    let seen = []
    try { seen = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]') } catch {}
    const known = new Set(Array.isArray(seen) ? seen : [])
    const recent = certificates.find(certificate => !known.has(certificate.id) &&
      Date.now() - Date.parse(certificate.issued_at) < RECENT)
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify([...new Set([...known, ...certificates.map(item => item.id)])].slice(-200))) } catch {}
    if (recent) setFresh(recent)
  }, [certificates])
  useEffect(() => {
    if (!fresh) return
    const timer = setTimeout(() => setFresh(null), 8000)
    return () => clearTimeout(timer)
  }, [fresh])
  return <AnimatePresence>
    {fresh && <m.div key={fresh.id} className="celebration" role="status"
      initial={{ opacity: 0, y: 24, scale: .9 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 16, scale: .95 }}>
      <m.span className="celebration-badge" aria-hidden="true"
        initial={{ scale: 0, rotate: -25 }} animate={{ scale: 1, rotate: 0 }}
        transition={{ type: 'spring', stiffness: 260, damping: 13, delay: .15 }}><Icon name="award" /></m.span>
      <div>
        <p className="celebration-kicker">Certificate earned</p>
        <p className="celebration-title">{fresh.course_title}</p>
        <Link href={'/dashboard/certificates/' + fresh.id}>View certificate</Link>
      </div>
      <button type="button" className="sheet-close" aria-label="Dismiss" onClick={() => setFresh(null)}><Icon name="close" /></button>
    </m.div>}
  </AnimatePresence>
}
