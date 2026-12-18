import { headers } from 'next/headers'
import { notFound } from 'next/navigation'
import { requireLearnerSession } from '../../lib/course-access'
import { WorkspaceSidebar } from '../site-header'

export default async function WorkspaceLayout({ children }) {
  const [{ role }, request] = await Promise.all([requireLearnerSession(), headers()])
  // Send the correct HTTP status before a loading boundary can start streaming.
  // Pages and actions still enforce access independently on every navigation.
  const route = new URL(request.get('x-worxana-return-path') || '/dashboard', 'https://workspace.invalid')
  const section = route.pathname.split('/')[2]
  if (role === 'admin' && (['orders', 'commerce', 'access', 'drive-sharing', 'settings'].includes(section)
    || (section === 'courses' && route.searchParams.get('view') === 'access'))) notFound()
  if (role === 'learner' && section && !['orders', 'learning', 'practice', 'progress', 'certificates', 'profile'].includes(section)) notFound()
  return <div className="shell centre-workspace">
    <WorkspaceSidebar role={role} />
    <div className="workspace-body">{children}</div>
  </div>
}
