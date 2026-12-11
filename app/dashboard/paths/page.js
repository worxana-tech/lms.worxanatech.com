import Link from 'next/link'
import { requireCourseStaff } from '../../../lib/course-access'
import { saveLearningPath } from './actions'

function PathForm({ path, courses }) {
  const ordered = new Map(path?.course_ids.map((id, index) => [id, index + 1]))
  return <form action={saveLearningPath.bind(null, path?.id ?? null)}>
    <label>Path name<input name="title" required maxLength={120} defaultValue={path?.title} /></label>
    <label>Description<textarea name="description" rows={3} maxLength={1200} defaultValue={path?.description} /></label>
    <details><summary>Choose courses and their order</summary>
      <p className="hint">Number the courses you want to include. Leave the others blank.</p>
      {courses.map(course => <label key={course.id}>{course.title}{course.status !== 'published' && ` (${course.status})`}
        <input name={`course-${course.id}`} type="number" min={1} max={50} defaultValue={ordered.get(course.id) ?? ''} />
      </label>)}
    </details>
    <label className="inline-check"><input type="checkbox" name="published" defaultChecked={path?.published} /> Publish path</label>
    <button className="button">{path ? 'Save path' : 'Create path'}</button>
  </form>
}

export default async function LearningPathEditor({ searchParams }) {
  const { client } = await requireCourseStaff()
  const { status } = await searchParams
  const [paths, courses] = await Promise.all([
    client.from('learning_paths').select('id,title,description,course_ids,published').order('title'),
    client.from('courses').select('id,title,status').order('title'),
  ])
  if (paths.error || courses.error) throw new Error('Learning path editor could not load')
  return <main id="main" className="shell workspace-page">
    <p className="crumbs"><Link href="/dashboard">Back to dashboard</Link></p>
    <h1>Manage learning paths</h1>
    {status === 'saved' && <p role="status" className="notice">Learning path saved.</p>}
    {['error', 'invalid'].includes(status) && <p role="status" className="notice">Use a unique order number for each selected course. All selected courses must be published before the path can go live.</p>}
    {paths.data.map(path => <details key={path.id} className="panel editor-panel">
      <summary>{path.title} · {path.published ? 'Published' : 'Draft'}</summary>
      <PathForm path={path} courses={courses.data} />
    </details>)}
    <section className="panel editor-panel"><h2>Create a learning path</h2>
      {courses.data.length ? <PathForm courses={courses.data} /> : <p>Add a course to create a learning path.</p>}
    </section>
  </main>
}
