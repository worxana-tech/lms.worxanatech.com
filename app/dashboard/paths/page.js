import { PageHeading, EmptyState } from '../heading'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { isRecordId, requireCourseStaff } from '../../../lib/course-access'
import { saveLearningPath } from './actions'
import { learningPathUrl } from './links'

function PathForm({ path, courses }) {
  const ordered = new Map(path?.course_ids.map((id, index) => [id, index + 1]))
  return <form action={saveLearningPath.bind(null, path?.id ?? null)}>
    <label>Path name<input name="title" required maxLength={120} defaultValue={path?.title} /></label>
    <label>Description<textarea name="description" rows={3} maxLength={1200} defaultValue={path?.description} /></label>
    <details open>
      <summary>Choose courses and their order</summary>
      <p className="hint">Enter a position for each course you want to include. Leave the others blank.</p>
      {courses.map(course => <label key={course.id}>{course.title}{course.status !== 'published' && ' (' + course.status + ')'}
        <input name={'course-' + course.id} type="number" min={1} max={50} defaultValue={ordered.get(course.id) ?? ''} />
      </label>)}
    </details>
    <label className="inline-check"><input type="checkbox" name="published" defaultChecked={path?.published} /> Publish path</label>
    <button className="button">{path ? 'Save path' : 'Create path'}</button>
  </form>
}

function PathNotice({ status }) {
  if (status === 'saved') return <p role="status" className="notice">Learning path saved.</p>
  if (status !== 'error' && status !== 'invalid') return null
  return <p role="status" className="notice">Use a unique order number for each selected course. All selected courses must be published before the path can go live.</p>
}

export default async function LearningPathEditor({ searchParams }) {
  const { client } = await requireCourseStaff()
  const { status, view, path } = await searchParams
  if (view === 'create' || isRecordId(path)) return <EditPath client={client} pathId={isRecordId(path) ? path : null} status={status} />

  const { data, error } = await client.from('learning_paths').select('id,title,description,course_ids,published').order('title').order('id')
  if (error) throw new Error('Learning paths could not be loaded')

  return <main id="main" className="shell workspace-page">
    <PageHeading section="Teaching" title="Manage learning paths" description="Group courses in the order learners should take them.">
      <Link className="button" href={learningPathUrl({ view: 'create' })}>Create learning path</Link>
    </PageHeading>
    <PathNotice status={status} />
    <section className="panel editor-panel">
      <h2>Learning paths</h2>
      {data.length ? <ul className="dashboard-list editor-records">{data.map(item => <li key={item.id}>
        <div>
          <Link prefetch={false} href={learningPathUrl({ path: item.id })}>{item.title}</Link>
          <p>{item.course_ids.length} {item.course_ids.length === 1 ? 'course' : 'courses'}</p>
          {item.description && <p>{item.description}</p>}
        </div>
        <span className="course-state" data-state={item.published ? 'published' : 'draft'}>{item.published ? 'Published' : 'Draft'}</span>
      </li>)}</ul> : <EmptyState icon="route" href={learningPathUrl({ view: 'create' })} action="Create a learning path">No learning paths yet.</EmptyState>}
    </section>
  </main>
}

async function EditPath({ client, pathId, status }) {
  const [existing, courses] = await Promise.all([
    pathId && client.from('learning_paths').select('id,title,description,course_ids,published').eq('id', pathId).maybeSingle(),
    client.from('courses').select('id,title,status').order('title').order('id'),
  ])
  if (existing?.error || courses.error) throw new Error('The learning path editor could not be loaded')
  const path = existing?.data
  if (pathId && !path) notFound()
  return <main id="main" className="shell workspace-page">
    <p className="crumbs"><Link href={learningPathUrl()}>All learning paths</Link></p>
    <h1>{path ? 'Edit ' + path.title : 'Create a learning path'}</h1>
    <PathNotice status={status} />
    <section className="panel editor-panel" aria-label="Learning path details">
      {courses.data.length ? <PathForm path={path} courses={courses.data} />
        : <p><Link href="/dashboard/courses?view=create">Add a course</Link> to create a learning path.</p>}
    </section>
  </main>
}
