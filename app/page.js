import { createClient } from '@supabase/supabase-js'
import Link from 'next/link'
import { CatalogueBrowser } from './catalogue-browser'
import { CaseLibrary } from './practice/case-library'
import { demoModeEnabled, getDemoCourses, learningPaths } from '../lib/demo-courses'
import { supabaseConnection } from '../lib/transport'

export const dynamic = 'force-dynamic'

async function getCatalogue() {
  const connection = supabaseConnection()
  if (!connection) return { message: 'The course catalogue is awaiting setup.' }

  try {
    const db = createClient(connection.url, connection.key, { auth: { persistSession: false } })
    const { data, error } = await db.from('courses')
      .select('id,title,summary')
      .eq('status', 'published')
      .order('title')
      .order('id')
      .abortSignal(AbortSignal.timeout(5000))
    if (!error && Array.isArray(data)) return { courses: data }
    console.error('Course catalogue query failed', error?.code)
  } catch {
    console.error('Course catalogue connection failed')
  }
  return { message: 'The catalogue is temporarily unavailable. Please try again later.' }
}

export default async function Catalogue({ searchParams }) {
  const demo = demoModeEnabled()
  const { courses, message } = demo ? { courses: getDemoCourses() } : await getCatalogue()
  const query = await searchParams
  const selected = demo && learningPaths.some(path => path.id === query.path) ? query.path : ''
  const hasCourses = Boolean(courses?.length)
  const catalogue = <CatalogueBrowser key={selected} courses={courses ?? []} paths={learningPaths}
    initialPath={selected} message={message} demo={demo} />
  return <main id="main" className="training-home">
    <section className="shell field-hero" aria-labelledby="hero-title">
      <img className="field-portrait" src="/training-hero.webp" alt="" width="1536" height="1024" fetchPriority="high" />
      <div className="field-intro">
        <h1 id="hero-title">Learn ServiceNow <span>one case at a time.</span></h1>
        <p>An email outage. A new starter. A service update. Take a seat at the practice desk and decide what happens next.</p>
        <div className="hero-actions">
          <Link className="field-primary" href={hasCourses ? '#catalogue' : '/practice/incident-triage'}>
            {hasCourses ? 'Explore courses' : 'Try a free case'} <span aria-hidden="true">→</span>
          </Link>
          <Link className="field-secondary" href={hasCourses ? '/practice/incident-triage' : '/contact'}>
            {hasCourses ? 'Try a free case' : 'Ask about training'}
          </Link>
        </div>
      </div>
    </section>
    <div className="shell learning-content">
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
      {hasCourses && catalogue}
      <CaseLibrary />
      {!hasCourses && catalogue}
    </div>
  </main>
}
