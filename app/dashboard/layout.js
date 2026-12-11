import { requireLearnerSession } from '../../lib/course-access'
import { WorkspaceSidebar } from '../site-header'

export default async function WorkspaceLayout({ children }) {
  const { role } = await requireLearnerSession()
  return <div className="shell centre-workspace">
    <WorkspaceSidebar role={role} />
    <div className="workspace-body">{children}</div>
  </div>
}
