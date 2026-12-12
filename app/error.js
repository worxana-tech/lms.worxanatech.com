'use client'

import { useBrand } from './brand-context'

import Link from 'next/link'

export default function Error({ reset }) {
  const brand = useBrand()
  return <main id="main" className="shell status-page">
    <section className="panel status-card" aria-labelledby="status-title">
      <p className="eyebrow">Something went wrong</p>
      <h1 id="status-title">This page didn’t load.</h1>
      <p>Your progress and orders are safe. Try again, and if it keeps happening, contact {brand.short}.</p>
      <p className="status-actions">
        <button type="button" className="button" onClick={() => reset()}>Try again</button>
        <Link className="button button-link secondary" href="/contact">Contact {brand.short}</Link>
      </p>
    </section>
  </main>
}
