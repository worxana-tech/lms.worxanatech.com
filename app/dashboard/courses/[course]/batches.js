import Link from 'next/link'
import { DateField } from '../../../date-field'
import { Icon } from '../../../icons'
import { dateTimeInIndia, indiaLocalInput } from '../../../../lib/dates'
import { batchDates, classDays, classTimes } from '../../../course-schedule'
import { Options } from '../../rule-controls'
import { courseEditorUrl } from '../editor-links'
import { archiveBatch, deleteBatch, moveLearner, saveBatch } from '../batch-actions'

export const BATCH_NOTICES = {
  'batch-added': 'Batch added.',
  'batch-saved': 'Batch saved.',
  'batch-archived': 'Batch archived. It no longer takes enrolments; its learners keep their place.',
  'batch-restored': 'Batch restored.',
  'batch-deleted': 'Batch deleted.',
  'batch-invalid': 'Check the highlighted values and try again.',
  'batch-dates': 'Choose a start date and an end date on or after it.',
  'batch-window': 'Enrolment must close after it opens, and no later than the end of the batch’s last day.',
  'batch-days': 'Choose at least one class day.',
  'batch-times': 'Classes must end after they start.',
  'batch-full-rule': 'With a seat limit, choose what happens when the batch is full. A waitlist also needs how many hours a freed seat is held (1 to 168).',
  'batch-in-use': 'This batch has learners, orders or lessons, so it cannot be deleted. Archive it instead.',
  'batch-error': 'The batch could not be saved. Try again.',
  moved: 'Learner moved.',
  'move-invalid': 'Choose a batch and give a reason.',
  'move-error': 'The learner could not be moved. Try again.',
}

const WEEKDAYS = [[1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat'], [7, 'Sun']]
const STATE_LABELS = { upcoming: ['Enrolment not open yet', 'muted'], open: ['Taking enrolments', 'good'], full: ['Full', 'warn'], closed: ['Enrolment closed', 'muted'] }
const hhmm = value => value ? String(value).slice(0, 5) : ''

function seatsText(batch, count) {
  if (batch.seat_limit === null) return `${count} learner${count === 1 ? '' : 's'} · no seat limit`
  return `${count} learner${count === 1 ? '' : 's'} · ${batch.seat_limit} seat${batch.seat_limit === 1 ? '' : 's'}`
}

export async function Batches({ client, course, selected, status }) {
  const [batchResult, optionResult, enrolmentResult] = await Promise.all([
    client.from('course_batches').select('*').eq('course_id', course.id).order('starts_on').order('name').order('id'),
    client.rpc('course_batch_options', { course: course.id }),
    client.from('course_enrolments').select('learner_id,batch_id,expires_at,revoked_at').eq('course_id', course.id),
  ])
  if (batchResult.error || optionResult.error || enrolmentResult.error) throw new Error('Batches could not be loaded')
  const batches = batchResult.data
  const seats = new Map(optionResult.data.map(row => [row.id, row]))
  const active = enrolmentResult.data.filter(row => !row.revoked_at && (!row.expires_at || Date.parse(row.expires_at) > Date.now()))
  const learnersIn = id => active.filter(row => row.batch_id === id)
  const notice = BATCH_NOTICES[status] && <p className="notice" role="status">{BATCH_NOTICES[status]}</p>

  if (selected === 'new' || batches.some(batch => batch.id === selected)) {
    const batch = batches.find(item => item.id === selected)
    return <BatchEditor client={client} course={course} batch={batch} batches={batches} seats={batch && seats.get(batch.id)}
      learners={batch ? learnersIn(batch.id) : []} notice={notice} />
  }

  const unassigned = course.enrolment_kind === 'batches' ? active.filter(row => !row.batch_id) : []
  const people = unassigned.length ? (await client.rpc('staff_people', { ids: unassigned.map(row => row.learner_id) })).data ?? [] : []
  const names = new Map(people.map(person => [person.id, person.full_name || person.email || 'Learner']))
  const open = batches.filter(batch => !batch.archived_at)

  return <section className="panel editor-panel batch-panel">
    {notice}
    <div className="editor-heading">
      <h2>Batches</h2>
      <Link className="button" href={courseEditorUrl(course.id, { view: 'classes', batch: 'new' })}>Add batch</Link>
    </div>
    {course.enrolment_kind !== 'batches' && <p className="notice">
      Learners join this course at any time. To run it in batches, choose “In batches” in <Link href={courseEditorUrl(course.id, { view: 'settings', topic: 'enrolment' })}>Enrolment</Link>. You can prepare batches first.
    </p>}
    {batches.length ? <ul className="dashboard-list editor-records batch-list">{batches.map(batch => {
      const row = seats.get(batch.id)
      const [label, tone] = batch.archived_at ? ['Archived', 'muted'] : STATE_LABELS[row?.state] ?? ['', 'muted']
      return <li key={batch.id}>
        <div>
          <Link prefetch={false} href={courseEditorUrl(course.id, { view: 'classes', batch: batch.id })}>{batch.name}</Link>
          <p>{batchDates(batch)} · {classDays(batch.class_days)} · {classTimes(batch.class_starts, batch.class_ends)}</p>
          <p>Enrolment {dateTimeInIndia(batch.enrol_opens_at)} to {dateTimeInIndia(batch.enrol_closes_at)} IST</p>
          <p className="batch-meta">{seatsText(batch, learnersIn(batch.id).length)}
            {row?.seats_left !== null && row?.seats_left !== undefined && ` · ${row.seats_left} left`}
            {row?.waitlist_count > 0 && ` · ${row.waitlist_count} on the waitlist`}</p>
        </div>
        {label && <span className="quiz-chip" data-tone={tone}>{label}</span>}
      </li>
    })}</ul> : <p className="hint">Add the first batch: its dates, enrolment window, class days and times, and an optional seat limit.</p>}

    {unassigned.length > 0 && <div className="subsection batch-unassigned">
      <h3>Learners not in a batch</h3>
      <p className="hint">They enrolled before this course ran in batches. They see shared lessons but not batch-only ones.</p>
      <ul className="dashboard-list">{unassigned.map(row => <li key={row.learner_id}>
        <div><strong>{names.get(row.learner_id) ?? 'Learner'}</strong></div>
        <MoveForm course={course.id} learner={row.learner_id} from={null} batches={open} label="Add to batch" />
      </li>)}</ul>
    </div>}
  </section>
}

async function BatchEditor({ client, course, batch, batches, seats, learners, notice }) {
  const [waitlist, lessons] = batch ? await Promise.all([
    client.from('batch_waitlist').select('learner_id,joined_at,offered_at,offer_expires_at').eq('batch_id', batch.id)
      .order('joined_at').order('learner_id'),
    client.from('lessons').select('id', { count: 'exact', head: true }).eq('batch_id', batch.id),
  ]) : [{ data: [] }, { count: 0 }]
  if (waitlist.error) throw new Error('The waitlist could not be loaded')
  const ids = [...learners.map(row => row.learner_id), ...waitlist.data.map(row => row.learner_id)]
  const people = ids.length ? (await client.rpc('staff_people', { ids })).data ?? [] : []
  const names = new Map(people.map(person => [person.id, person.full_name || person.email || 'Learner']))
  const others = batches.filter(item => item.id !== batch?.id && !item.archived_at)
  const now = Date.now()

  return <section className="panel editor-panel batch-panel">
    {notice}
    <div className="editor-heading">
      <h2>{batch ? batch.name : 'Add batch'}</h2>
      <Link href={courseEditorUrl(course.id, { view: 'classes' })}>All batches</Link>
    </div>
    {batch?.archived_at && <p className="notice">This batch is archived: it is hidden from the course page and takes no enrolments.</p>}
    <BatchForm course={course.id} batch={batch} />

    {batch && <>
      <div className="subsection">
        <h3>Learners · {learners.length}{batch.seat_limit !== null ? ` of ${batch.seat_limit}` : ''}</h3>
        {seats?.seats_left !== null && seats?.seats_left !== undefined && <p className="hint">{seats.seats_left} seat{seats.seats_left === 1 ? '' : 's'} left, counting orders being paid and seats held for the waitlist.</p>}
        {learners.length ? <ul className="dashboard-list batch-learners">{learners.map(row => <li key={row.learner_id}>
          <div><strong>{names.get(row.learner_id) ?? 'Learner'}</strong>
            {row.expires_at && <p>Access until {dateTimeInIndia(row.expires_at)} IST</p>}</div>
          {others.length > 0 && <MoveForm course={course.id} learner={row.learner_id} from={batch.id} batches={others} label="Move" />}
        </li>)}</ul> : <p className="hint">No learners in this batch yet.</p>}
      </div>

      {batch.waitlist && <div className="subsection">
        <h3>Waitlist · {waitlist.data.length}</h3>
        <p className="hint">When a seat frees up it is held for the next learner for {batch.offer_hours} hour{batch.offer_hours === 1 ? '' : 's'}. They get a notification; if they do not enrol in time, the seat passes on.</p>
        {waitlist.data.length ? <ol className="dashboard-list batch-waitlist">{waitlist.data.map(row => {
          const held = row.offer_expires_at && Date.parse(row.offer_expires_at) > now
          return <li key={row.learner_id}>
            <div><strong>{names.get(row.learner_id) ?? 'Learner'}</strong><p>Joined {dateTimeInIndia(row.joined_at)} IST</p></div>
            {held && <span className="quiz-chip" data-tone="good">Seat held until {dateTimeInIndia(row.offer_expires_at)} IST</span>}
          </li>
        })}</ol> : <p className="hint">Nobody is waiting.</p>}
      </div>}

      <details className="subsection">
        <summary>Archive or delete batch</summary>
        <form action={archiveBatch.bind(null, course.id, batch.id, !batch.archived_at)}>
          <button className="button">{batch.archived_at ? 'Restore batch' : 'Archive batch'}</button>
        </form>
        {!learners.length && !lessons.count && <form className="subsection" action={deleteBatch.bind(null, course.id, batch.id)}>
          <label className="inline-check"><input name="confirm" type="checkbox" required /> Permanently delete this unused batch</label>
          <button className="button">Delete batch</button>
        </form>}
      </details>
    </>}
  </section>
}

function BatchForm({ course, batch }) {
  const days = new Set((batch?.class_days ?? []).map(Number))
  const fullRule = batch?.seat_limit === null || batch?.seat_limit === undefined ? null : batch.waitlist ? 'waitlist' : 'close'
  return <form action={saveBatch.bind(null, course, batch?.id ?? null)} className="quiz-settings batch-form">
    <div className="rule-scroll">
    <label>Batch name<input name="name" required maxLength={80} defaultValue={batch?.name ?? ''} placeholder="For example: January weekday evenings" /></label>
    <div className="rule-row">
      <DateField label="Starts on" name="starts_on" type="date" required defaultValue={batch?.starts_on ?? ''} />
      <DateField label="Ends on" name="ends_on" type="date" required defaultValue={batch?.ends_on ?? ''} />
    </div>
    <div className="rule-row">
      <DateField label="Enrolment opens (IST)" name="enrol_opens_at" type="datetime-local" required defaultValue={indiaLocalInput(batch?.enrol_opens_at)} />
      <DateField label="Enrolment closes (IST)" name="enrol_closes_at" type="datetime-local" required defaultValue={indiaLocalInput(batch?.enrol_closes_at)} />
    </div>
    <fieldset className="rule">
      <legend>Class days</legend>
      <div className="weekday-picker">{WEEKDAYS.map(([value, label]) => <label key={value}>
        <input type="checkbox" name="class_days" value={value} defaultChecked={days.has(value)} /><span>{label}</span>
      </label>)}</div>
    </fieldset>
    <div className="rule-row">
      <label>Classes start (IST)<input name="class_starts" type="time" required defaultValue={hhmm(batch?.class_starts)} /></label>
      <label>Classes end (IST)<input name="class_ends" type="time" required defaultValue={hhmm(batch?.class_ends)} /></label>
    </div>
    <label>Seat limit
      <input name="seat_limit" type="number" min={1} max={10000} step={1} placeholder="No limit" defaultValue={batch?.seat_limit ?? ''} />
      <small className="rule-hint">Leave empty for no limit. Orders being paid and seats held for the waitlist count as taken.</small></label>
    <Options name="when_full" value={fullRule} legend="When the batch is full" show="full"
      options={[['close', 'Stop enrolments', 'Learners see that the batch is full'],
        ['waitlist', 'Keep a waitlist', 'Learners join a queue; a freed seat is held for the next one in line']]} />
    <label data-show="offer">Hold a freed seat for (hours)
      <input name="offer_hours" type="number" min={1} max={168} step={1} defaultValue={batch?.offer_hours ?? ''} />
      <small className="rule-hint">How long the next learner on the waitlist has to enrol before the seat passes on.</small></label>
    </div>
    <div className="quiz-save-bar"><button className="button"><Icon name="circleCheck" />{batch ? 'Save batch' : 'Add batch'}</button></div>
  </form>
}

function MoveForm({ course, learner, from, batches, label }) {
  if (!batches.length) return null
  return <form action={moveLearner.bind(null, course, learner, from)} className="batch-move">
    <label>Batch<select name="batch" required defaultValue="">
      <option value="" disabled>Choose a batch</option>
      {batches.map(batch => <option key={batch.id} value={batch.id}>{batch.name}</option>)}
    </select></label>
    <label>Reason<input name="reason" required maxLength={500} placeholder="For example: prefers weekend classes" /></label>
    <button className="button secondary">{label}</button>
  </form>
}
