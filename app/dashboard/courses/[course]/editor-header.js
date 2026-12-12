import Link from 'next/link'
import { courseEditorUrl } from '../editor-links'

export function CourseEditorHeader({ course, title, role, active, status }) {
  const assessment = active === 'assessment'
  return <>
    <p className="crumbs"><Link href="/dashboard/courses">All courses</Link></p>
    <header className="workspace-banner dashboard-heading">
      {assessment && <p>{title}</p>}
      <h1>{assessment ? 'Manage assessment' : title}</h1>
      {status && <span className="editor-course-status">{status}</span>}
    </header>
    <nav className="staff-section-nav" aria-label="Course editor sections">
      {[
        ['lessons', 'Lessons and materials', courseEditorUrl(course)],
        ['settings', 'Course settings', courseEditorUrl(course, { view: 'settings' })],
        ['schedule', 'Schedule', courseEditorUrl(course, { view: 'schedule' })],
        ['batches', 'Batches', courseEditorUrl(course, { view: 'batches' })],
        ['certificate', 'Certificate', courseEditorUrl(course, { view: 'certificate' })],
        ['assessment', 'Assessment', courseEditorUrl(course) + '/quiz'],
        ['attendance', 'Attendance', courseEditorUrl(course, { view: 'attendance' })],
        ...(role === 'super_admin' ? [['access', 'Pricing and access', courseEditorUrl(course, { view: 'access' })]] : []),
      ].map(([key, label, href]) => <Link key={key} prefetch={false} href={href} aria-current={active === key ? 'page' : undefined}>{label}</Link>)}
    </nav>
  </>
}
