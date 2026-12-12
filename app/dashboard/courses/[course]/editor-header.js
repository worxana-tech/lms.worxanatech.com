import { SetupChecklist, loadChecklist } from './setup-checklist'
import { EditorTabs } from './editor-tabs'
import Link from 'next/link'
import { courseEditorUrl } from '../editor-links'

export async function CourseEditorHeader({ course, title, role, active, status, client, checklist }) {
  const setup = checklist === undefined ? await loadChecklist(client, course) : checklist
  const assessment = active === 'assessment'
  return <>
    <p className="crumbs"><Link href="/dashboard/courses">All courses</Link></p>
    <header className="workspace-banner dashboard-heading">
      {assessment && <p>{title}</p>}
      <h1>{assessment ? 'Manage assessment' : title}</h1>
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
    <SetupChecklist checklist={setup} course={course} />
  </>
}
