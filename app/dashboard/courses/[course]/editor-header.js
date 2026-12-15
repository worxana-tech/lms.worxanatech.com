import { SetupChecklist, loadChecklist } from './setup-checklist'
import { EditorTabs } from './editor-tabs'
import Link from 'next/link'
import { courseEditorUrl } from '../editor-links'

export async function CourseEditorHeader({ course, title, role, active, status, client, checklist, wizard }) {
  const setup = checklist === undefined ? await loadChecklist(client, course) : checklist
  return <>
    <header className="editor-title">
      <h1 title={title}>{title}</h1>
      {status && <span className="editor-course-status">{status}</span>}
    </header>
    <EditorTabs active={active}>
      {[
        ['lessons', 'Lessons and materials', courseEditorUrl(course)],
        ['settings', 'Course settings', courseEditorUrl(course, { view: 'settings' })],
        ['schedule', 'Schedule', courseEditorUrl(course, { view: 'schedule' })],
        ['batches', 'Batches', courseEditorUrl(course, { view: 'batches' })],
        ['certificate', 'Certificate', courseEditorUrl(course, { view: 'certificate' })],
        ['notifications', 'Notifications', courseEditorUrl(course, { view: 'notifications' })],
        ['assessment', 'Assessment', courseEditorUrl(course) + '/quiz'],
        ['attendance', 'Attendance', courseEditorUrl(course, { view: 'attendance' })],
        ...(role === 'super_admin' ? [['access', 'Pricing and access', courseEditorUrl(course, { view: 'access' })]] : []),
      ].map(([key, label, href]) => <Link key={key} prefetch={false} href={href} aria-current={active === key ? 'page' : undefined}>{label}</Link>)}
    </EditorTabs>
    {!wizard && <SetupChecklist checklist={setup} course={course} />}
  </>
}
