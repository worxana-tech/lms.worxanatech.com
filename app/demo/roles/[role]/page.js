import Link from 'next/link'
import { notFound } from 'next/navigation'
import { demoModeEnabled } from '../../../../lib/demo-courses'
import { AccessQueue, CourseQueue } from './widgets'
import './roles.css'

export const dynamic = 'force-dynamic'

const accounts = {
  learner: {
    label: 'Learner', name: 'Ananya Rao', initials: 'AR', email: 'ananya.learner@example.com',
    title: 'My learning', description: 'Pick up where you left off or check the status of your courses.',
    links: [['Overview', 'overview'], ['Continue learning', 'learning'], ['My orders', 'orders']],
    metrics: [['Enrolled courses', '2'], ['Lessons completed', '4 of 6'], ['Certificates earned', '1']],
  },
  admin: {
    label: 'Admin', name: 'Ravi Menon', initials: 'RM', email: 'ravi.admin@example.com',
    title: 'Course administration', description: 'Review courses in progress and manage lesson publishing.',
    links: [['Overview', 'overview'], ['Manage courses', 'courses'], ['Course activity', 'activity']],
    metrics: [['Published courses', '4'], ['Draft courses', '2'], ['Enrolled learners', '18']],
  },
  'super-admin': {
    label: 'Super Admin', name: 'Meera Iyer', initials: 'MI', email: 'meera.superadmin@example.com',
    title: 'Payments and approvals', description: 'Review verified payments and decide when a learner gets access.',
    links: [['Overview', 'overview'], ['Approval queue', 'approvals'], ['Bank ledger', 'ledger']],
    metrics: [['Verified collections', '₹7,500'], ['Awaiting approval', '1'], ['Awaiting payment', '1']],
  },
}

const demoCourses = [
  { title: 'ServiceNow Platform Essentials', lessons: 3, state: 'Published' },
  { title: 'IT Service Management Fundamentals', lessons: 3, state: 'Published' },
  { title: 'Workflow Automation with Flow Designer', lessons: 3, state: 'Draft' },
]

const orders = [
  { id: 'WX-1042', learner: 'Ananya Rao', course: 'ServiceNow Platform Essentials', amount: '₹3,500', state: 'Access approved' },
  { id: 'WX-1043', learner: 'Kiran Das', course: 'Workflow Automation with Flow Designer', amount: '₹4,000', state: 'Payment verified' },
  { id: 'WX-1044', learner: 'Sara Thomas', course: 'CMDB and Configuration Data', amount: '₹3,500', state: 'Awaiting payment' },
]

export default async function RoleDashboard({ params }) {
  const { role } = await params
  if (!demoModeEnabled() || !Object.hasOwn(accounts, role)) notFound()
  const account = accounts[role]
  return <main id="main" className="role-demo">
    <div className="shell role-toolbar">
      <Link href="/">Back to training</Link>
      <nav className="role-switch" aria-label="Demo accounts">
        {Object.entries(accounts).map(([key, item]) => <Link href={`/demo/roles/${key}`} key={key}
          aria-current={key === role ? 'page' : undefined}>{item.label}</Link>)}
      </nav>
    </div>
    <div className="shell role-layout">
      <aside className="role-sidebar">
        <div className="role-identity"><span className="role-avatar" aria-hidden="true">{account.initials}</span>
          <div><strong>{account.name}</strong><span>{account.email}</span></div>
        </div>
        <p className="demo-label">Demo {account.label} account</p>
        <nav aria-label={`${account.label} sections`}>
          {account.links.map(([label, id]) => <a key={id} href={`#${id}`}>{label}</a>)}
        </nav>
      </aside>
      <div className="role-content" id="overview">
        <p className="eyebrow">{account.label} dashboard</p>
        <h1>{account.title}</h1>
        <p className="role-description">{account.description}</p>
        <dl className="role-metrics">{account.metrics.map(([label, value]) => <div key={label}>
          <dt>{label}</dt><dd>{value}</dd>
        </div>)}</dl>
        {role === 'learner' && <LearnerView />}
        {role === 'admin' && <AdminView />}
        {role === 'super-admin' && <SuperAdminView />}
      </div>
    </div>
  </main>
}

function LearnerView() {
  return <>
    <section className="role-panel" id="learning">
      <h2>Continue learning</h2>
      <div className="role-progress">
        <div><h3>ServiceNow Platform Essentials</h3><p>2 of 3 lessons complete</p></div>
        <progress value={2} max={3} aria-label="ServiceNow Platform Essentials progress" />
        <Link className="button button-link" href="/demo/platform-essentials">Open course</Link>
      </div>
      <div className="role-progress">
        <div><h3>IT Service Management Fundamentals</h3><p>2 of 3 lessons complete</p></div>
        <progress value={2} max={3} aria-label="IT Service Management Fundamentals progress" />
        <Link className="button button-link" href="/demo/itsm-fundamentals">Open course</Link>
      </div>
    </section>
    <section className="role-panel" id="orders">
      <h2>My orders</h2>
      <div className="role-event"><p>ServiceNow Platform Essentials <span className="demo-secondary">WX-1042 · ₹3,500</span></p>
        <span className="demo-state" data-state="Access approved">Access approved</span>
      </div>
    </section>
  </>
}

function AdminView() {
  return <>
    <section className="role-panel" id="courses">
      <h2>Manage courses</h2>
      <p><Link href="/demo/quiz">Manage assessment · Word quiz upload →</Link></p>
      <CourseQueue courses={demoCourses} />
    </section>
    <section className="role-panel" id="activity">
      <h2>Course activity</h2>
      <div className="role-event"><p>Google Meet attendance recorded <span className="demo-secondary">IT Service Management Fundamentals</span></p><span>12 learners</span></div>
      <div className="role-event"><p>Assessment passes <span className="demo-secondary">ServiceNow Platform Essentials</span></p><span>8 learners</span></div>
    </section>
  </>
}

function SuperAdminView() {
  return <>
    <p><Link href="/demo/quiz">Manage assessment · Word quiz upload →</Link></p>
    <section className="role-panel" id="approvals">
      <h2>Approval queue</h2>
      <AccessQueue orders={orders} />
    </section>
    <section className="role-panel" id="ledger">
      <h2>Bank ledger</h2>
      <div className="role-event"><p>WX-1042 <span className="demo-secondary">Demo reference UPI-842730</span></p><span>₹3,500 verified</span></div>
      <div className="role-event"><p>WX-1043 <span className="demo-secondary">Demo reference UPI-842731</span></p><span>₹4,000 verified</span></div>
    </section>
  </>
}
