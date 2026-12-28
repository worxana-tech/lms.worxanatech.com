import { platformSettings } from '../lib/platform-settings'
import { Suspense } from 'react'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { getAccountSession } from '../lib/course-access'
import { BrandMark } from './site-header'
import { CatalogueBrowser } from './catalogue-browser'
import { CourseCard } from './course-card'
import { demoModeEnabled, getDemoCourses, learningPaths } from '../lib/demo-courses'
import { getCatalogue } from './catalogue-data'
import { LegacyHomeLinks } from './legacy-home-links'
import { Icon } from './icons'
import { LinkPending } from './navigation-feedback'
import { PageLoading } from './page-loading'

import { HomeCopy } from './home-copy'

export const dynamic = 'force-dynamic'

// Decorative preview of the real learner app (sample data), framed as a phone.
function HeroVisual() {
  return <div className="hero-visual product-preview" aria-hidden="true">
    <span className="hv-orb hv-orb-a" />
    <div className="pv-phone">
      <div className="pv-screen">
        <div className="pv-status"><span>9:41</span><span className="pv-island" /><span className="pv-signal" /></div>
        <div className="pv-header"><BrandMark className="pv-logo" /><span className="pv-avatar">AK</span></div>
        <p className="pv-date">Monday, 14 December</p>
        <p className="pv-hello">Good evening, Ananya</p>
        <div className="pv-stats">
          <span><b className="tone-violet"><Icon name="book" /></b><strong>3</strong><small>Courses</small></span>
          <span><b className="tone-rose"><Icon name="flame" /></b><strong>12</strong><small>Day streak</small></span>
        </div>
        <div className="pv-card pv-next">
          <div><small>Up next</small><strong>Incident management</strong><span className="pv-button">Continue <Icon name="arrow" /></span></div>
          <span className="pv-ring"><svg viewBox="0 0 44 44"><circle cx="22" cy="22" r="18" /><circle cx="22" cy="22" r="18" /></svg><em>68%</em></span>
        </div>
        <div className="pv-card pv-session">
          <span className="pv-cal"><small>DEC</small><strong>14</strong></span>
          <div><small>Today · 7:00 PM IST</small><strong>Live class: Flow Designer</strong></div>
        </div>
        <div className="pv-tabbar">
          <span className="is-active"><Icon name="home" /></span><span><Icon name="book" /></span>
          <span><Icon name="target" /></span><span><Icon name="compass" /></span><span><Icon name="user" /></span>
        </div>
      </div>
    </div>
    <div className="hv-glass hv-chip hv-cert"><span className="hv-chip-icon"><Icon name="award" /></span>
      <span>Certificate earned<small>Verifiable online</small></span></div>
    <div className="hv-glass hv-chip hv-score"><span className="hv-chip-icon"><Icon name="clipboard" /></span>
      <span>Assessment<small>Passed · 92%</small></span></div>
    <span className="hv-orb hv-orb-b" />
  </div>
}

function HeroCourses({ courses }) {
  const shown = courses.slice(0, 3)
  return <section className="hero-courses" data-count={shown.length} aria-labelledby="hero-courses-title">
    <h2 id="hero-courses-title" className="sr-only">Courses you can join</h2>
    <div className="course-list"><ul className="course-cards">
      {shown.map((course, index) => <CourseCard key={course.id} course={course} index={index} href={`/courses/${course.id}`} />)}
    </ul></div>
    <Link className="hero-all" href="/catalogue">{courses.length > 1 ? `See all ${courses.length} courses` : 'See the course list'} <span aria-hidden="true">→</span></Link>
  </section>
}

// Who may see this page is settled before anything is sent, so a learner still gets a real redirect.
export default async function Home({ searchParams }) {
  const session = await getAccountSession()
  if (session.user && session.role === 'learner' && !session.termsRequired) redirect('/dashboard')
  return <Suspense fallback={<PageLoading label="Loading…" shape="catalogue" />}><HomeContent searchParams={searchParams} /></Suspense>
}

async function HomeContent({ searchParams }) {
  const settings = await platformSettings()
  const features = ['video', 'layers', 'clipboard', 'award'].map((icon, i) => ({
    icon, title: settings['card_' + (i + 1) + '_title'], text: settings['card_' + (i + 1) + '_text'],
  }))
  const demo = demoModeEnabled()
  const { courses, message } = demo ? { courses: getDemoCourses() } : await getCatalogue()
  const query = await searchParams
  const selected = demo && learningPaths.some(path => path.id === query.path) ? query.path : ''
  const hasCourses = Boolean(courses?.length)
  const published = !demo && hasCourses
  const featuredCase = '/practice/incident-triage'
  return <main id="main" className="training-home">
    <LegacyHomeLinks />
    {query.account === 'signed-out' && <p className="shell notice sign-out-notice" role="status">You’ve signed out.</p>}
    {query.account === 'sign-out-error' && <p className="shell notice sign-out-notice" role="alert">Sign-out didn’t complete. Open the account menu to try again.</p>}
    <section className="training-hero" aria-labelledby="hero-title">
      <div className="shell hero-inner">
        <div className="hero-copy">
          <HomeCopy settings={settings} />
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
        {published ? <HeroCourses courses={courses} /> : <HeroVisual />}
      </div>
    </section>
    <div className="shell training-content">
      <section className="feature-row" aria-label="How learning works">
        {features.map(feature => <article className="feature" key={feature.icon}>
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
      {!published && <CatalogueBrowser key={selected} courses={courses ?? []} paths={learningPaths} initialPath={selected} message={message} demo={demo} onHome />}
    </div>
  </main>
}
