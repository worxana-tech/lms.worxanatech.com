import Link from 'next/link'
import { LegacyHomeLinks } from './legacy-home-links'

export default function Home() {
  return <main id="main" className="training-home">
    <LegacyHomeLinks />
    <section className="shell field-hero" aria-labelledby="hero-title">
      <img className="field-portrait" src="/training-hero.webp" alt="" width="1536" height="1024" fetchPriority="high" />
      <div className="field-intro">
        <h1 id="hero-title">Build confidence <span>with ServiceNow.</span></h1>
        <p>Explore training, try a practical scenario and grow your skills at your own pace.</p>
        <div className="hero-actions">
          <Link className="field-primary" href="/catalogue">Explore courses <span aria-hidden="true">→</span></Link>
          <Link className="field-secondary" href="/practice">Try a free case</Link>
        </div>
      </div>
    </section>
    <section className="shell home-introduction">
      <h2>Find your next step</h2>
      <div className="home-links">
        <Link href="/catalogue"><strong>Explore courses</strong><span>Find the training that fits your goals.</span><b aria-hidden="true">↗</b></Link>
        <Link href="/practice"><strong>Try a practice case</strong><span>Make a decision and get instant feedback.</span><b aria-hidden="true">↗</b></Link>
        <Link href="/learning-paths"><strong>Browse learning paths</strong><span>See courses organised around a learning goal.</span><b aria-hidden="true">↗</b></Link>
      </div>
    </section>
  </main>
}
