import Link from 'next/link'
import { courseEditorUrl } from '../editor-links'

export async function loadChecklist(client, course) {
  const { data, error } = await client.rpc('course_setup_checklist', { course })
  if (error || !Array.isArray(data) || !data.length) return null
  const required = data.filter(item => item.area !== 'Quizzes')
  const done = required.filter(item => item.done).length
  return { items: data, done, total: required.length }
}

export function SetupChecklist({ checklist, course }) {
  if (!checklist) return <p role="status" className="notice">Setup could not be checked. Reload before publishing.</p>
  const { items, done, total } = checklist
  const areas = [...new Set(items.map(item => item.area))]
  return <details className="panel course-checklist">
    <summary>
      <span>Setup · {done} of {total} chosen</span>
      <progress value={done} max={total} aria-label="Required course settings" />
      {done === total && <span className="quiz-chip" data-tone="good">Ready to publish</span>}
    </summary>
    {done * 2 < total && <Link prefetch={false} href={courseEditorUrl(course, { view: 'settings' }) + '&copy=open#copy-settings'}>
      Copy settings from another course
    </Link>}
    <div className="checklist-areas">{areas.map(area => <section key={area}>
      <h3>{area}</h3>
      {area === 'Quizzes' && <p className="hint">These don’t block course publishing.</p>}
      <ul>{items.filter(item => item.area === area).map(({ label, done, quiz_id }) =>
        <li key={quiz_id ?? label}><Link prefetch={false} data-done={done}
          href={quiz_id ? courseEditorUrl(course) + '/quiz/' + quiz_id : courseEditorUrl(course, { view: area.toLowerCase() })}>
          <span aria-label={done ? 'Done' : 'Incomplete'} role="img">{done ? '✓' : '○'}</span>{label}
        </Link></li>)}</ul>
    </section>)}</div>
  </details>
}
