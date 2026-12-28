import Link from 'next/link'
import { PublicCourseTabs } from '../section-tabs'
import { RetryPage } from '../navigation-feedback'
import { sessionClient } from '../../lib/supabase'
import { demoModeEnabled, learningPaths } from '../../lib/demo-courses'

export const metadata = { title: 'Learning paths', description: 'ServiceNow courses in the order to take them, grouped by the role you want.' }

export default async function LearningPaths() {
  if (demoModeEnabled()) return <main id="main" className="shell workspace-page">
    <PublicCourseTabs />
    <h1>Learning paths</h1>
    <div className="workspace-columns">{learningPaths.map(path => <article className="panel" key={path.id}>
      <h2>{path.title}</h2><p>{path.description}</p>
      <Link href={`/catalogue?path=${path.id}`}>Explore courses →</Link>
    </article>)}</div>
  </main>
  const client = await sessionClient()
  const result = client && await client.rpc('published_learning_paths')
  return <main id="main" className="shell workspace-page">
    <PublicCourseTabs />
    <h1>Learning paths</h1>
    {!result || result.error ? <div className="catalogue-empty"><p role="status">Learning paths could not be loaded.</p><RetryPage /></div> : result.data.length ?
      <div className="workspace-columns">{result.data.map(path => <article className="panel" key={path.id}>
        <h2>{path.title}</h2><p>{path.description}</p>
        <ol>{path.courses.map(course => <li key={course.id}><Link href={`/courses/${course.id}`}>{course.title}</Link></li>)}</ol>
      </article>)}</div> : <div className="catalogue-empty">
        <p>No learning paths are open yet. You can try an individual case while you wait.</p>
        <Link className="button" href="/practice">Visit the practice desk</Link>
      </div>}
  </main>
}
