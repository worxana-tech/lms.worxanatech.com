import Link from 'next/link'
import { notFound } from 'next/navigation'
import { requireLearnerSession } from '../../../lib/course-access'
import { dayLabel } from '../../../lib/analytics'
import { Icon } from '../../icons'
import { BarChart, LineChart } from '../analytics/charts'
import { PageHeading } from '../heading'
import { StreakCard, activityDays, currentStreak } from '../learner-widgets'
import '../../analytics.css'

export const metadata = { title: 'My progress' }

const indiaDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' })
const count = value => new Intl.NumberFormat('en-IN').format(Number(value ?? 0))
const percent = value => (value == null ? '—' : `${Number(value).toLocaleString('en-IN', { maximumFractionDigits: 1 })}%`)

export default async function ProgressPage() {
  const { client, user, role } = await requireLearnerSession()
  if (role !== 'learner') notFound()
  const since = new Date(Date.now() - 148 * 86400000).toISOString()
  const [report, activity, overview] = await Promise.all([
    client.rpc('learner_progress_report'),
    client.from('lesson_progress').select('viewed_at,completed_at').eq('learner_id', user.id).gte('viewed_at', since).limit(2000),
    client.rpc('learner_course_overview'),
  ])
  if (report.error || !report.data) {
    return <main id="main" className="shell workspace-page progress-page">
      <PageHeading section="Learning" title="My progress" description="Your lessons, quiz scores, practice and attendance." />
      <p className="notice">Your progress could not be loaded. Try again in a moment.</p>
    </main>
  }
  const { weeks = [], quizzes = [], topics = [], attendance, certificates } = report.data
  const days = activityDays(activity.data ?? [])
  const streak = currentStreak(days)
  const courses = overview.error ? null : overview.data ?? []
  const lessonsDone = courses?.reduce((sum, course) => sum + Number(course.completed_lessons ?? 0), 0)
  const lessons = weeks.reduce((sum, week) => sum + Number(week.value), 0)
  const marks = [...new Set(quizzes.map(quiz => quiz.pass_mark).filter(mark => mark != null).map(Number))]
  const sharedMark = marks.length === 1 ? marks[0] : null
  return <main id="main" className="shell workspace-page progress-page">
    <PageHeading section="Learning" title="My progress" description="Your lessons, quiz scores, practice and attendance. Only you and your course staff can see this." />
    {!lessons && !quizzes.length && !topics.length && <div className="notice progress-start">
      <p>These charts fill in as you finish lessons, quizzes and practice.</p>
      <Link className="button secondary" href="/dashboard/learning">Go to my courses</Link>
    </div>}
    <dl className="analytics-metrics progress-metrics">
      <div><dt>Courses</dt><dd>{courses ? count(courses.length) : '—'}</dd>
        <dd className="metric-foot"><Link href="/dashboard/learning">See my courses</Link></dd></div>
      <div><dt>Lessons done</dt><dd>{courses ? count(lessonsDone) : '—'}</dd><dd className="metric-foot">All time</dd></div>
      <div><dt>Day streak</dt><dd>{count(streak)}</dd><dd className="metric-foot">{streak ? 'Keep it going today' : 'Open a lesson to start one'}</dd></div>
      <div><dt>Lessons in 12 weeks</dt><dd>{count(lessons)}</dd><dd className="metric-foot">Completed lessons</dd></div>
      <div><dt>Attendance</dt><dd>{percent(attendance)}</dd><dd className="metric-foot">{attendance == null ? 'No live classes marked yet' : 'Live classes attended'}</dd></div>
      <div><dt>Certificates</dt><dd>{count(certificates)}</dd>
        <dd className="metric-foot"><Link href="/dashboard/certificates">See certificates</Link></dd></div>
    </dl>
    <div className="analytics-grid">
      <section className="panel analytics-panel" aria-labelledby="weekly-title">
        <header><div><h2 id="weekly-title">Lessons completed per week</h2><p className="hint">The last 12 weeks. Weeks start on Monday.</p></div></header>
        <BarChart title="Lessons completed per week" yLabel="Lessons"
          bars={weeks.map(week => ({ key: week.week, label: dayLabel(week.week), short: `Week of ${dayLabel(week.week)}`, value: week.value }))} />
      </section>
      <section className="panel analytics-panel" aria-labelledby="scores-title">
        <header><div><h2 id="scores-title">Quiz scores</h2>
          <p className="hint">{sharedMark != null ? 'The dashed line is the pass mark.' : quizzes.length ? 'Each point shows its own pass mark.' : 'Graded quizzes with released results.'}</p></div></header>
        <LineChart tidyLabels title="Quiz scores over time" yLabel="Score (%)" max={100} format={value => percent(value)}
          threshold={sharedMark ?? undefined} thresholdLabel={sharedMark != null ? `Pass mark ${percent(sharedMark)}` : undefined}
          points={quizzes.map(quiz => ({ key: quiz.id, label: dayLabel(indiaDay.format(new Date(quiz.at))), short: quiz.title, value: Number(quiz.percent),
            note: [quiz.title, quiz.course_title, quiz.pass_mark != null && `pass mark ${percent(quiz.pass_mark)}`].filter(Boolean).join(', ') }))} />
      </section>
    </div>
    <StreakCard counts={days} streak={streak} />
    <section className="panel analytics-panel" aria-labelledby="topics-title">
      <header><div><h2 id="topics-title">Practice by topic</h2><p className="hint">Weakest first. Practice never changes your grades.</p></div></header>
      {topics.length ? <ul className="topic-list">{topics.map(topic => <li key={topic.topic}>
        <strong>{topic.topic}</strong>
        <span className="topic-meter"><meter min={0} max={100} low={50} high={80} optimum={100} value={Number(topic.accuracy ?? 0)} />
          {percent(topic.accuracy)} correct · {count(topic.attempts)} {Number(topic.attempts) === 1 ? 'round' : 'rounds'}</span>
        <Link className="button secondary" href={topic.topic === 'No topic' ? '/dashboard/practice' : `/dashboard/practice?topic=${encodeURIComponent(topic.topic)}`}>
          <Icon name="target" />Practise</Link>
      </li>)}</ul> : <p className="chart-empty"><span>No practice rounds yet. <Link href="/dashboard/practice">Try a practice set</Link></span></p>}
    </section>
  </main>
}
