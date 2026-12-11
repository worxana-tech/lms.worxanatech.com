import Link from 'next/link'

export const metadata = { title: 'Page not found | Worxana Technologies' }

export default function NotFound() {
  return <main id="main" className="shell status-page">
    <section className="panel status-card" aria-labelledby="status-title">
      <p className="status-code" aria-hidden="true">404</p>
      <p className="eyebrow">Page not found</p>
      <h1 id="status-title">This page isn’t here.</h1>
      <p>The link may be old, or the course may no longer be published. Check the address or head back to the catalogue.</p>
      <p className="status-actions">
        <Link className="button button-link" href="/#catalogue">Browse courses</Link>
        <Link className="button button-link secondary" href="/dashboard">Go to my account</Link>
      </p>
    </section>
  </main>
}
