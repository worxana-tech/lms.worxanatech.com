import '../setup.css'
import Link from 'next/link'
import { changeCourseStatus } from '../actions'
import { courseEditorUrl } from '../editor-links'
import { courseTopics, validateStep } from '../setup-fields'
import { CopySettings } from './copy-settings'

const days = (value, after = '') => value && `${value} ${value === '1' ? 'day' : 'days'}${after}`

function hours(v) {
  const minutes = Number(v.total_minutes)
  return v.total_hours && [Number(v.total_hours) && v.total_hours + ' h', minutes && minutes + ' min'].filter(Boolean).join(' ')
}

// One line per topic, in the words staff use. Empty means nothing has been chosen.
export function topicSummary(id, v) {
  const parts = {
    'about-course': () => [v.category, v.level && v.level[0].toUpperCase() + v.level.slice(1), v.language, hours(v), v.instructor && 'by ' + v.instructor],
    'lesson-rules': () => [
      { free: 'Lessons in any order', sequential: 'Lessons in order' }[v.lesson_order],
      { all: 'all open at once', date: 'each opens on its date', days: 'each opens some days after enrolment' }[v.lesson_release],
      v.join_window_minutes && (v.join_window_minutes === '0' ? 'Join opens at class time' : `Join opens ${v.join_window_minutes} min before class`),
      v.recording_access === 'days' ? v.recording_days && 'recordings stay ' + days(v.recording_days) : v.recording_access && 'recordings stay for the access period',
    ],
    enrolment: () => [
      { open: 'Learners join any time', batches: 'Learners join in batches' }[v.enrolment_kind],
      v.access_mode === 'days' ? days(v.default_access_days, ' of access') : v.access_mode === 'date' ? v.access_until && 'access until ' + v.access_until.split('-').reverse().join('/')
        : v.access_mode && v.access_after_end_days && `access until ${days(v.access_after_end_days)} after the batch ends`,
      { results: 'results and certificate stay', read: 'lessons stay readable' }[v.after_expiry],
    ],
    certificate: () => v.certificate_enabled !== 'yes' ? [v.certificate_enabled && 'No certificate'] : [
      { auto: 'Issued automatically', claim: 'Learner claims it', approve: 'Staff approve each one' }[v.certificate_issue] ?? 'Certificate on',
      v.certificate_lessons && v.certificate_lessons + '% of lessons',
      v.certificate_attendance && v.certificate_attendance + '% of live classes',
      { none: 'no quiz', required: 'final assessment', all: 'all graded quizzes', if_configured: 'final assessment if there is one' }[v.certificate_quiz],
    ],
    notifications: () => {
      const rules = { notify_class: 'class reminder', notify_lesson: 'new lesson', notify_access: 'access ending', notify_results: 'results', notify_certificate: 'certificate' }
      if (!Object.keys(rules).some(key => v[key])) return []
      const on = Object.keys(rules).filter(key => v[key] === 'yes').map(key => rules[key])
      return [on.length ? 'Learners are told about: ' + on.join(', ') : 'No notifications']
    },
  }[id]().filter(Boolean)
  return parts.join(' · ')
}

const STATUS = {
  unpublished: ['Unpublish', 'Hides the course from everyone but staff. Enrolled learners cannot open it until you publish it again.'],
  archived: ['Archive', 'Hides the course from everyone but staff, for a course you no longer run. Nothing is deleted.'],
  draft: ['Move back to draft', 'Hides the course from everyone but staff while you rework it.'],
}

export function SettingsList({ client, record, query, state }) {
  const actions = Object.entries(STATUS).filter(([status]) => status !== record.status && !(status === 'unpublished' && record.status === 'draft'))
  return <>
    <section className="panel editor-panel" aria-labelledby="settings-title">
      <h2 id="settings-title">Settings</h2>
      <ul className="dashboard-list editor-records settings-topics">{courseTopics(state.values, state.meta).map(topic => {
        const summary = topicSummary(topic.id, state.values)
        const unfinished = summary && Object.keys(validateStep(topic, state.values, state.meta)).length > 0
        return <li key={topic.id}>
          <div><strong>{topic.title}</strong><p>{summary || 'Not chosen yet'}{unfinished && ' · Some choices are missing'}</p></div>
          <Link prefetch={false} href={courseEditorUrl(record.id, { view: 'settings', topic: topic.id })} aria-label={'Edit ' + topic.title}>Edit</Link>
        </li>
      })}</ul>
    </section>
    <details className="panel settings-copy" open={query.copy === 'open' || Boolean(query.source)}>
      <summary>More</summary>
      <section className="course-status-actions" aria-labelledby="course-status-title">
        <h3 id="course-status-title">Course status</h3>
        {actions.map(([status, [label, hint]]) => <form key={status} action={changeCourseStatus.bind(null, record.id)}>
          <button className="button secondary" name="status" value={status}>{label}</button><p className="hint">{hint}</p>
        </form>)}
      </section>
      <CopySettings client={client} course={record} query={query} />
    </details>
  </>
}
