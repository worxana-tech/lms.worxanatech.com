import Link from 'next/link'
import { courseEditorUrl } from '../editor-links'
import { stepUrl } from './setup-state'

export async function loadChecklist(client, course) {
  const { data, error } = await client.rpc('course_setup_checklist', { course })
  return error || !Array.isArray(data) || !data.length ? null : { items: data }
}

const LESSON_RULES = ['Lesson order', 'How lessons are released', 'When the Join button appears', 'How long recordings stay available']
const ABOUT = ['Course language', 'Total hours', 'Weekly effort']

function itemUrl(course, { area, label, quiz_id }) {
  if (quiz_id) return courseEditorUrl(course) + '/quiz/' + quiz_id
  if (area === 'Batches') return courseEditorUrl(course, { view: 'classes' })
  const topic = area === 'Certificate' ? 'certificate' : area === 'Notifications' ? 'notifications'
    : LESSON_RULES.includes(label) ? 'lesson-rules' : ABOUT.includes(label) ? 'about-course' : 'enrolment'
  return courseEditorUrl(course, { view: 'settings', topic })
}

// The database lists the rules. The course page's own text and the price are checked here, so the count matches the review step.
export function SetupChecklist({ checklist, pending, course, role }) {
  if (!checklist) return <p role="status" className="notice">Setup could not be checked. Reload before publishing.</p>
  const page = [['basics', 'Title, category, level and summary'], ['details', 'Description, outcomes and instructor'], ['price', 'Price']]
    .map(([id, label]) => ({ area: 'Course page', label: id === 'price' && role !== 'super_admin' ? 'Price (Super Admin)' : label,
      done: !pending.some(step => step.id === id), href: stepUrl(course, id, role) }))
  const items = [...page, ...checklist.items.map(item => ({ ...item, href: itemUrl(course, item) }))]
  const required = items.filter(item => item.area !== 'Quizzes')
  const done = required.filter(item => item.done).length
  const areas = [...new Set(items.map(item => item.area))]
  return <details className="panel course-checklist">
    <summary>
      <span>Setup · {done} of {required.length} chosen</span>
      <progress value={done} max={required.length} aria-label="Required course settings" />
    </summary>
    {done * 2 < required.length && <Link prefetch={false} href={courseEditorUrl(course, { view: 'settings' }) + '&copy=open#copy-settings'}>
      Copy settings from another course
    </Link>}
    <div className="checklist-areas">{areas.map(area => <section key={area}>
      <h3>{area}</h3>
      {area === 'Quizzes' && <p className="hint">These don’t block course publishing.</p>}
      <ul>{items.filter(item => item.area === area).map(({ label, done, quiz_id, href }) => {
        const text = <><span aria-label={done ? 'Done' : 'Incomplete'} role="img">{done ? '✓' : '○'}</span>{label}</>
        return <li key={quiz_id ?? label}>{href ? <Link prefetch={false} data-done={done} href={href}>{text}</Link> : <p>{text}</p>}</li>
      })}</ul>
    </section>)}</div>
  </details>
}
