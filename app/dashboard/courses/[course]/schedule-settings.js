import Link from 'next/link'
import { Icon } from '../../../icons'
import { courseEditorUrl } from '../editor-links'
import { Options, SetupRing } from '../../rule-controls'
import { saveScheduleSettings } from '../schedule-actions'
import { scheduleChecklist } from '../schedule-rules'

export const SCHEDULE_NOTICES = {
  saved: 'Schedule saved.',
  invalid: 'Check the highlighted values and try again.',
  'past-date': 'Choose an access end date in the future.',
  'batch-access': 'Access that runs until the batch ends needs the course to run in batches, and a number of days (0 or more).',
  'need-batch': 'Add a batch on the Batches tab first: a published course needs at least one batch before it switches to batches.',
  'open-orders': 'This course still has orders waiting for payment or approval. Approve or close them before switching to batches.',
  blocked: 'This course is published, so every schedule rule must stay chosen. Unpublish the course first to clear a rule.',
  error: 'The schedule could not be saved. Try again.',
}

const LANGUAGES = ['English', 'Telugu', 'Hindi', 'Tamil', 'Kannada', 'Malayalam', 'Telugu and English', 'Hindi and English']

// An India date (YYYY-MM-DD) for a date input.
const indiaDate = value => value ? new Date(Date.parse(value) + 5.5 * 3600000).toISOString().slice(0, 10) : ''

export function ScheduleSettings({ course, status, batchCount }) {
  const checklist = scheduleChecklist(course, Date.now(), batchCount)
  const done = checklist.filter(item => item.done).length
  const hours = course.duration_minutes === null ? '' : Math.floor(course.duration_minutes / 60)
  const minutes = course.duration_minutes === null ? '' : course.duration_minutes % 60
  return <div className="schedule-editor">
    {SCHEDULE_NOTICES[status] && <p className="notice" role="status">{SCHEDULE_NOTICES[status]}</p>}
    <section className="panel quiz-overview" aria-labelledby="schedule-overview">
      <div className="quiz-overview-main">
        <p className="quiz-overview-kicker">
          <span className="quiz-chip" data-tone={done === checklist.length ? 'good' : 'muted'}>
            {done === checklist.length ? 'Schedule complete' : 'Schedule not finished'}
          </span>
        </p>
        <h2 id="schedule-overview">Schedule</h2>
        <SetupRing done={done} total={checklist.length} />
      </div>
      {done < checklist.length && <details className="quiz-checklist" open>
        <summary>Setup checklist · {checklist.length - done} left</summary>
        <ul>{checklist.map(item => <li key={item.label} data-done={item.done || undefined}>
          <Icon name={item.done ? 'circleCheck' : 'clock'} /><span>{item.label}</span>
          {item.label === 'At least one batch' ? <Link href={courseEditorUrl(course.id, { view: 'batches' })}>Batches</Link> : <small>Schedule</small>}
        </li>)}</ul>
      </details>}
    </section>

    <form action={saveScheduleSettings.bind(null, course.id)} className="quiz-settings schedule-settings">
      <section className="panel rule-section" aria-labelledby="schedule-about">
        <h3 id="schedule-about">About the course</h3>
        <p className="rule-hint">Shown to learners on the course page.</p>
        <div className="rule-row">
          <label>Language
            <input name="language" maxLength={40} list="course-languages" defaultValue={course.language ?? ''} placeholder="For example: English" />
            <datalist id="course-languages">{LANGUAGES.map(language => <option key={language} value={language} />)}</datalist></label>
          <label>Weekly effort (hours)
            <input name="weekly_effort_hours" type="number" min={0.5} max={80} step={0.5} defaultValue={course.weekly_effort_hours ?? ''} />
            <small className="rule-hint">How much time a learner should plan each week.</small></label>
        </div>
        <fieldset className="rule">
          <legend>Total hours</legend>
          <div className="duration-inputs">
            <label><input name="total_hours" type="number" min={0} max={166} step={1} defaultValue={hours} aria-label="Hours" /><span>hours</span></label>
            <label><input name="total_minutes" type="number" min={0} max={59} step={1} defaultValue={minutes} aria-label="Minutes" /><span>minutes</span></label>
          </div>
        </fieldset>
      </section>

      <section className="panel rule-section" aria-labelledby="schedule-lessons">
        <h3 id="schedule-lessons">Lessons</h3>
        <Options name="lesson_order" value={course.lesson_order} legend="Lesson order"
          hint="Applies to every learner straight away. Special lessons are never held back by order."
          options={[['free', 'Any order', 'Learners open lessons in whatever order they like'],
            ['sequential', 'In order', 'Each lesson opens once the one before it is marked complete']]} />
        <Options name="lesson_release" value={course.lesson_release} legend="When lessons become available"
          hint="For the last two choices, set each lesson’s date or day count when you edit the lesson. A lesson with nothing set is available straight away."
          options={[['all', 'All at once', 'Every published lesson is available as soon as the learner enrols'],
            ['date', 'On a date and time', 'Each lesson opens at the date and time you set on it'],
            ['days', 'Days after enrolment', 'Each lesson opens a set number of days after the learner enrols']]} />
      </section>

      <section className="panel rule-section" aria-labelledby="schedule-live">
        <h3 id="schedule-live">Live classes</h3>
        <div className="rule-row">
          <label>Join button appears (minutes before the class)
            <input name="join_window_minutes" type="number" min={0} max={1440} step={1} defaultValue={course.join_window_minutes ?? ''} />
            <small className="rule-hint">0 shows it at the start time. It disappears when the class ends.</small></label>
        </div>
        <Options name="recording_access" value={course.recording_access} legend="Recordings stay available"
          options={[['access', 'Until course access ends'], ['days', 'For a set number of days after each class']]} />
        <label data-show="recdays">Days after the class
          <input name="recording_days" type="number" min={1} max={3650} step={1} defaultValue={course.recording_days ?? ''} /></label>
      </section>

      <section className="panel rule-section" aria-labelledby="schedule-joining">
        <h3 id="schedule-joining">Enrolment</h3>
        <Options name="enrolment_kind" value={course.enrolment_kind} legend="How learners join"
          hint="Batches have their own start and end dates, enrolment window, class days and times, and an optional seat limit with a waitlist."
          options={[['open', 'Any time', 'Learners enrol whenever they like and learn at their own pace'],
            ['batches', 'In batches', 'Learners choose a batch and join its live classes']]} />
        <p className="rule-hint"><Link href={courseEditorUrl(course.id, { view: 'batches' })}>Manage batches</Link> · {batchCount} active.
          {course.status === 'published' && course.enrolment_kind !== 'batches' && !batchCount && ' A published course needs at least one batch before it can switch to batches.'}</p>
      </section>

      <section className="panel rule-section" aria-labelledby="schedule-access">
        <h3 id="schedule-access">Access</h3>
        <Options name="access_mode" value={course.access_mode} legend="How long does access last?"
          hint="Applies to new enrolments. Learners already enrolled keep their current end date; change one learner’s date from the Learners page."
          options={[['days', 'A number of days', 'Counted from the day the learner enrols'],
            ['date', 'Until a fixed date', 'Everyone’s access ends on the same day'],
            ['batch_end', 'Until the batch ends, plus some days', 'Each learner’s access ends a set number of days after their batch’s last day']]} />
        <label data-show="accessdays">Days of access
          <input name="access_days" type="number" min={1} max={3650} step={1}
            defaultValue={course.access_mode === 'days' ? course.default_access_days ?? '' : ''} /></label>
        <label data-show="accessbatch">Days after the batch ends
          <input name="access_after_end_days" type="number" min={0} max={3650} step={1} defaultValue={course.access_after_end_days ?? ''} />
          <small className="rule-hint">0 ends access at the end of the batch’s last day (India time).</small></label>
        <label data-show="accessdate">Access ends on
          <input name="access_until" type="date" defaultValue={indiaDate(course.access_until)} />
          <small className="rule-hint">Access lasts until the end of this day (India time).</small></label>
        <Options name="after_expiry" value={course.after_expiry} legend="When access ends, the learner keeps"
          options={[['results', 'Results and certificate only', 'Lessons close; quiz results and certificates stay'],
            ['read', 'Read-only lessons', 'Lesson notes and handouts stay readable. Live classes, recordings, progress and quizzes end.']]} />
      </section>
      <div className="quiz-save-bar"><button className="button">Save schedule</button></div>
    </form>
  </div>
}
