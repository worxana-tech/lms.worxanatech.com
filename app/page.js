import Link from 'next/link'
import { CatalogueBrowser } from './catalogue-browser'
import { demoModeEnabled, getDemoCourses, learningPaths } from '../lib/demo-courses'
import { getCatalogue } from './catalogue-data'
import { LegacyHomeLinks } from './legacy-home-links'
import { Icon } from './icons'
import { LinkPending } from './navigation-feedback'

export const dynamic = 'force-dynamic'

const features = [
  { icon: 'video', title: 'Live classes', text: 'Join scheduled sessions on Google Meet, with your attendance recorded.' },
  { icon: 'layers', title: 'Learn at your pace', text: 'Lessons, notes and class recordings in one place, whenever you need them.' },
  { icon: 'clipboard', title: 'Assessments', text: 'Timed course assessments that show exactly where you stand.' },
  { icon: 'award', title: 'Certificates', text: 'Complete a course and earn a certificate anyone can verify online.' },
]

// Decorative product preview that replaces the old stock photo.
function HeroVisual() {
  return <div className="hero-visual" aria-hidden="true">
    <span className="hv-orb hv-orb-a" />
    <div className="hv-glass hv-main">
      <div className="hv-head">
        <span className="hv-icon"><Icon name="play" /></span>
        <span><span className="hv-kicker">Continue learning</span><span className="hv-title">ServiceNow Fundamentals</span></span>
        <span className="hv-ring"><span>68%</span></span>
      </div>
      <div className="hv-bar"><span /></div>
      <div className="hv-meta"><span>14 of 20 lessons</span><span>6 left</span></div>
      <div className="hv-rows">
        <div className="hv-row"><Icon name="circleCheck" className="done" />Platform overview<em>12 min</em></div>
        <div className="hv-row"><Icon name="circleCheck" className="done" />Lists, forms and filters<em>18 min</em></div>
        <div className="hv-row is-next"><Icon name="play" className="next" />Incident management<em>Up next</em></div>
      </div>
    </div>
    <div className="hv-glass hv-chip hv-cert"><span className="hv-chip-icon"><Icon name="award" /></span>
      <span>Certificate earned<small>Verifiable online</small></span></div>
    <div className="hv-glass hv-chip hv-live"><span className="hv-chip-icon"><span className="hv-pulse" /></span>
      <span>Live class<small>Today · 7:00 PM IST</small></span></div>
    <div className="hv-glass hv-chip hv-score"><span className="hv-chip-icon"><Icon name="clipboard" /></span>
      <span>Assessment<small>Passed · 92%</small></span></div>
    <span className="hv-orb hv-orb-b" />
  </div>
}

export default async function Home({ searchParams }) {
  const demo = demoModeEnabled()
  const { courses, message } = demo ? { courses: getDemoCourses() } : await getCatalogue()
  const query = await searchParams
  const selected = demo && learningPaths.some(path => path.id === query.path) ? query.path : ''
  const hasCourses = Boolean(courses?.length)
  const featuredCase = '/practice/incident-triage'
  return <main id="main" className="training-home">
    <LegacyHomeLinks />
    {query.account === 'signed-out' && <p className="shell notice sign-out-notice" role="status">You’ve signed out.</p>}
    {query.account === 'sign-out-error' && <p className="shell notice sign-out-notice" role="alert">Sign-out didn’t complete. Open the account menu to try again.</p>}
    <section className="training-hero" aria-labelledby="hero-title">
      <div className="shell hero-inner">
        <div className="hero-copy">
          <p className="eyebrow">Worxana Learning Centre</p>
          <h1 id="hero-title">Build skills for<br className="desktop-break" /> <span>what’s next.</span></h1>
          <p>Learn ServiceNow through practical courses, hands-on exercises, and paths for the role you want to grow into.</p>
          <div className="hero-actions">
            <Link className="button hero-primary transition-link" href={hasCourses ? '/catalogue' : featuredCase}>
              {hasCourses ? 'Browse courses' : 'Try a free case'} <span aria-hidden="true">→</span><LinkPending />
            </Link>
            <Link className="hero-secondary" href={hasCourses ? featuredCase : '/contact'}>
              {hasCourses ? 'Try a free case' : 'Ask about upcoming training'}
            </Link>
          </div>
          <p className="hero-points">
            <span><Icon name="circleCheck" />Live classes</span>
            <span><Icon name="circleCheck" />Recorded lessons</span>
            <span><Icon name="circleCheck" />Certificates</span>
          </p>
        </div>
        <HeroVisual />
      </div>
    </section>
    <div className="shell training-content">
      <section className="feature-row" aria-label="How learning works">
        {features.map(feature => <article className="feature" key={feature.title}>
          <span className="feature-icon"><Icon name={feature.icon} /></span>
          <h3>{feature.title}</h3>
          <p>{feature.text}</p>
        </article>)}
      </section>
      {demo && <section id="paths" aria-labelledby="paths-title">
        <div className="section-title">
          <p className="eyebrow">Learn by role</p>
          <h2 id="paths-title">Explore learning paths</h2>
        </div>
        <ul className="path-grid">
          {learningPaths.map(path => <li className="path-card" key={path.id} data-theme={path.theme}>
            <span className="path-symbol" aria-hidden="true">{path.tag}</span>
            <div><h3><Link href={`/?path=${path.id}#catalogue`}>{path.title}</Link></h3><p>{path.description}</p></div>
          </li>)}
        </ul>
      </section>}
      <CatalogueBrowser key={selected} courses={courses ?? []} paths={learningPaths} initialPath={selected} message={message} demo={demo} showPractice={false} />
    </div>
  </main>
}
