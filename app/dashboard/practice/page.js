import Link from 'next/link'
import { notFound } from 'next/navigation'
import { requireLearnerSession } from '../../../lib/course-access'
import { platformSettings } from '../../../lib/platform-settings'
import { dateInIndia } from '../../../lib/dates'
import { Icon } from '../../icons'
import { PageHeading } from '../heading'
import { SetupWizard } from '../courses/setup-wizard'
import { practiceMeta } from '../courses/setup-server'
import { savePracticeSettings } from './actions'
import { PracticeAction } from './parts'
import '../../practice.css'

export async function generateMetadata() {
  const { brand } = await platformSettings()
  return { title: 'Practice | ' + brand.short }
}

const NOTICES = { deleted: 'Practice set deleted.' }

export default async function Practice({ searchParams }) {
  const { client, role } = await requireLearnerSession()
  const { status, topic, view } = await searchParams
  if (role === 'learner') return <LearnerPractice client={client} topic={typeof topic === 'string' ? topic : ''} />
  if (!['admin', 'super_admin'].includes(role)) notFound()
  if (view === 'create') {
    const meta = await practiceMeta(client)
    if (!meta) throw new Error('Practice could not load')
    return <main id="main" className="shell quiz-editor">
      <Link className="editor-parent" href="/dashboard/practice">← Practice</Link>
      <header className="editor-title"><h1>Create a practice set</h1></header>
      <SetupWizard guided meta={{ kind: 'practice', ...meta, questionCount: 0, questionProblems: ['Add an active question.'] }}
        action={savePracticeSettings} />
    </main>
  }
  return <StaffPractice client={client} status={status} />
}

async function StaffPractice({ client, status }) {
  const { data, error } = await client.rpc('staff_practice_sets')
  if (error) throw new Error('Practice sets could not load')
  return <main id="main" className="dashboard-overview practice-staff">
    <PageHeading section="Teaching" title="Practice"
      description="Practice sets let learners test themselves as often as you allow. They never count toward grades, progress or certificates.">
      <Link className="button" href="/dashboard/practice?view=create"><Icon name="plus" />Create practice set</Link>
    </PageHeading>
    {NOTICES[status] && <p className="notice" role="status">{NOTICES[status]}</p>}
    {data.length === 0 ? <div className="workspace-empty"><Icon name="target" />
      <p>No practice sets yet. Create one, choose who can use it, then add questions or import them from Word or PDF.</p></div>
      : <ul className="quiz-admin-list practice-admin-list">{data.map(set => <li key={set.id}>
        <Link href={`/dashboard/practice/${set.id}`} className="quiz-admin-row">
          <span className="quiz-admin-icon" aria-hidden="true"><Icon name="target" /></span>
          <span className="quiz-admin-main">
            <strong>{set.title}</strong>
            <span className="quiz-admin-meta">
              {set.topic ? <span className="quiz-chip">{set.topic}</span> : <span className="quiz-chip" data-tone="muted">No topic</span>}
              <span className="quiz-chip" data-tone={set.audience === 'free' ? 'accent' : undefined}>
                {set.audience === 'free' ? 'Free' : set.audience === 'course' ? set.course_title : 'Audience not chosen'}</span>
              <span>{set.questions} {set.questions === 1 ? 'question' : 'questions'}</span>
              <span>· {set.attempts} {set.attempts === 1 ? 'round' : 'rounds'}</span>
              {set.average != null && <span>· average {Number(set.average)}%</span>}
            </span>
          </span>
          <span className="quiz-admin-state" data-state={set.published ? 'live' : 'setup'}>{set.published ? 'Published' : 'Draft'}</span>
        </Link>
      </li>)}</ul>}
  </main>
}

async function LearnerPractice({ client, topic }) {
  const { data, error } = await client.rpc('learner_practice_sets')
  const sets = data ?? []
  const topics = [...new Set(sets.map(set => set.topic).filter(Boolean))].sort((a, b) => a.localeCompare(b))
  const chosen = topics.includes(topic) ? topic : ''
  const shown = chosen ? sets.filter(set => set.topic === chosen) : sets
  return <main id="main" className="dashboard-overview practice-learner">
    <PageHeading section="Learning" title="Practice"
      description="Test yourself as often as you like. Practice never affects your grades, progress or certificates." />
    {error ? <p className="notice" role="status">Practice sets could not be loaded. Refresh the page to try again.</p>
      : !sets.length ? <div className="workspace-empty"><Icon name="target" /><p>No practice sets are open for you yet.</p>
        <div className="hero-actions">
          <Link className="button secondary" href="/dashboard/learning">Go to my courses</Link>
          <Link className="text-action" href="/practice">Try a free case study</Link>
        </div></div>
      : <>
        {topics.length > 1 && <nav className="topic-chips" aria-label="Filter by topic">
          <Link href="/dashboard/practice" aria-current={!chosen ? 'page' : undefined}>All topics</Link>
          {topics.map(name => <Link key={name} href={'/dashboard/practice?topic=' + encodeURIComponent(name)}
            aria-current={chosen === name ? 'page' : undefined}>{name}</Link>)}
        </nav>}
        <ul className="practice-grid">{shown.map(set => <li key={set.id} className="practice-card">
          <div className="practice-card-top">
            <span className="practice-topic">{set.topic}</span>
            <span className="quiz-chip" data-tone={set.audience === 'free' ? 'accent' : undefined}>{set.audience === 'free' ? 'Free' : set.course_title}</span>
          </div>
          <h2><Link href={`/dashboard/practice/${set.id}`}>{set.title}</Link></h2>
          <dl className="practice-stats">
            <div><dt>Questions</dt><dd>{set.question_count}</dd></div>
            <div><dt>Best score</dt><dd>{set.best_percent == null ? '—' : `${Number(set.best_percent)}%`}</dd></div>
            <div><dt>Last practised</dt><dd>{set.last_practised ? dateInIndia(set.last_practised) : 'Not yet'}</dd></div>
          </dl>
          <PracticeAction set={set} />
        </li>)}</ul>
      </>}
  </main>
}
