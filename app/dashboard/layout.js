import { headers } from 'next/headers'
import { notFound } from 'next/navigation'
import { requireLearnerSession } from '../../lib/course-access'
import { StaffTabs } from '../section-tabs'
import { WorkspaceSidebar } from '../site-header'

export default async function WorkspaceLayout({ children }) {
  const [{ role }, request] = await Promise.all([requireLearnerSession(), headers()])
  // Send the correct HTTP status before a loading boundary can start streaming.
  // Pages and actions still enforce access independently on every navigation.
  const route = new URL(request.get('x-worxana-return-path') || '/dashboard', 'https://workspace.invalid')
  const section = route.pathname.split('/')[2]
  if (role === 'admin' && (['orders', 'commerce', 'access', 'drive-sharing', 'settings'].includes(section)
    || (section === 'analytics' && route.searchParams.get('tab') === 'revenue')
    || (section === 'courses' && ['access', 'price'].includes(route.searchParams.get('view'))))) notFound()
  if (role === 'learner' && section && !['orders', 'learning', 'practice', 'progress', 'certificates', 'profile'].includes(section)) notFound()
  const learner = role === 'learner'
  return <div className={learner ? 'shell centre-workspace one-column' : 'shell centre-workspace'}>
    {!learner && <WorkspaceSidebar role={role} />}
    <div className="workspace-body">{!learner && <StaffTabs role={role} />}{children}</div>
  </div>
}
