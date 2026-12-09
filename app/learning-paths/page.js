import Link from 'next/link'
import { sessionClient } from '../../lib/supabase'

export default async function LearningPaths() {
  const client = await sessionClient()
  const result = client && await client.rpc('published_learning_paths')
  return <main id="main" className="shell workspace-page">
    <p><Link href="/#catalogue">Course catalogue</Link></p>
    <h1>Learning paths</h1>
    {!result || result.error ? <p className="notice">Learning paths could not be loaded.</p> : result.data.length ?
      <div className="workspace-columns">{result.data.map(path => <article className="panel" key={path.id}>
        <h2>{path.title}</h2><p>{path.description}</p>
        <ol>{path.courses.map(course => <li key={course.id}><Link href={`/courses/${course.id}`}>{course.title}</Link></li>)}</ol>
      </article>)}</div> : <p className="notice">Learning paths will appear as Worxana publishes them.</p>}
  </main>
}
