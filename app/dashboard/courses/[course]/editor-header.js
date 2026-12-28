import Link from 'next/link'
import { courseEditorUrl } from '../editor-links'
import { SetupChecklist } from './setup-checklist'
import { missingPlaces, setupState } from './setup-state'

// `focused` screens (setup steps, one settings topic) hide the setup list so only the form is on screen.
export function CourseEditorHeader({ record, role, active, checklist, focused }) {
  const course = record.id
  const state = setupState(record, checklist, role)
  const missing = record.status === 'published' ? missingPlaces(course, state.pending, role, state) : []
  const setup = courseEditorUrl(course, { view: 'setup' })
  return <>
    <header className="editor-title">
      <h1 title={record.title}>{record.title}</h1>
      {record.status && <span className="editor-course-status">{record.status}</span>}
      {active !== 'setup' && (state.unfinished || state.ready) && <Link className="button secondary editor-setup-link" prefetch={false} href={setup}>
        {state.unfinished ? 'Continue setup' : 'Review and publish'}</Link>}
    </header>
    <nav className="staff-section-nav course-editor-tabs" aria-label="Course editor sections">
      {[
        ['lessons', 'Lessons', courseEditorUrl(course)],
        ['quizzes', 'Quizzes', courseEditorUrl(course) + '/quiz'],
        ['classes', 'Classes', courseEditorUrl(course, { view: 'classes' })],
        ['settings', 'Settings', courseEditorUrl(course, { view: 'settings' })],
        ...(role === 'super_admin' ? [['price', 'Price', courseEditorUrl(course, { view: 'price' })]] : []),
      ].map(([key, label, href]) => <Link key={key} prefetch={false} href={href} aria-current={active === key ? 'page' : undefined}>{label}</Link>)}
    </nav>
    {missing.length > 0 && !focused && <p className="notice" role="status">This course is missing: {missing.map(([title, href], i) =>
      <span key={title}>{i > 0 && ', '}{href ? <Link href={href}>{title}</Link> : title}</span>)}.</p>}
    {!focused && (state.unfinished || !checklist) && <SetupChecklist checklist={checklist} pending={state.pending} course={course} role={role} />}
  </>
}
