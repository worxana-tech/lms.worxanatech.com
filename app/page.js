import { createClient } from '@supabase/supabase-js'
import Link from 'next/link'
import { CatalogueBrowser } from './catalogue-browser'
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
  return <main id="main" className="training-home">
    <section className="training-hero" aria-labelledby="hero-title">
      <div className="shell hero-inner">
        <div className="hero-copy">
          <h1 id="hero-title">Build your <span>ServiceNow skills.</span></h1>
          <p>Follow a learning path or choose a course. Work through lessons at your own pace and check your understanding with quizzes.</p>
          <div className="hero-actions">
            <a className="button hero-primary" href="#catalogue">Explore courses <span aria-hidden="true">→</span></a>
            <Link className="hero-secondary" href={demo ? '#paths' : '/learning-paths'}>View learning paths</Link>
          </div>
        </div>
        <div className="hero-art" aria-hidden="true">
          <div className="aqua-orbit" />
          <div className="aqua-orb"><span className="aqua-orb-inner">W</span></div>
        </div>
      </div>
    </section>
    <div className="shell training-content">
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
      <CatalogueBrowser key={selected} courses={courses ?? []} paths={learningPaths} initialPath={selected} message={message} demo={demo} />
    </div>
  </main>
}
