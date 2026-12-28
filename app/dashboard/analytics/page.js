import Form from 'next/form'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Suspense } from 'react'
import { getAccountSession, requireCourseStaff } from '../../../lib/course-access'
import { GRAINS, RANGES, analyticsFilters, analyticsHref, change, dayLabel, monthLabel, periodLabel, rpcFilters } from '../../../lib/analytics'
import { dateInIndia, whenInIndia } from '../../../lib/dates'
import { formatInr } from '../../../lib/money'
import { pageNumber } from '../../../lib/paging'
import { Icon } from '../../icons'
import { analyticsTabs } from '../../navigation'
import { SectionTabs } from '../../section-tabs'
import { PageHeading } from '../heading'
import { Paging } from '../paging'
import { BarChart, ChartNumbers, LineChart, StepBars } from './charts'
import { FilterBox } from './filter-box'
import '../../analytics.css'

// Same rule as the page: anyone it shows "This page isn’t here." to gets the not-found title too.
export async function generateMetadata({ searchParams }) {
  const [session, query] = await Promise.all([getAccountSession(), searchParams])
  const allowed = session.role === 'super_admin' || (session.role === 'admin' && query?.tab !== 'revenue')
  return { title: allowed ? 'Analytics' : 'Page not found' }
}

const count = value => new Intl.NumberFormat('en-IN').format(Number(value ?? 0))
const percent = value => (value == null ? '—' : `${Number(value).toLocaleString('en-IN', { maximumFractionDigits: 1 })}%`)
const duration = seconds => {
  if (seconds == null) return '—'
  const minutes = Math.floor(seconds / 60)
  return minutes ? `${minutes} min ${seconds % 60} s` : `${seconds} s`
}

const VIEWS = { overview: Overview, courses: Courses, quizzes: Quizzes, revenue: Revenue }

export default async function AnalyticsPage({ searchParams }) {
  const { client, role } = await requireCourseStaff()
  const query = await searchParams
  const filters = analyticsFilters(query)
  const owner = role === 'super_admin'
  if (filters.tab === 'revenue' && !owner) notFound()
  const [courses, batches] = await Promise.all([
    client.from('courses').select('id,title').neq('status', 'archived').order('title').limit(500),
    filters.course ? client.from('course_batches').select('id,name').eq('course_id', filters.course).is('archived_at', null).order('starts_on') : null,
  ])
  if (filters.batch && !(batches?.data ?? []).some(batch => batch.id === filters.batch)) filters.batch = null
  const page = pageNumber(query.page)
  const View = VIEWS[filters.tab]
  return <>
    <SectionTabs label="Analytics views" tabs={analyticsTabs.filter(({ tab }) => owner || tab !== 'revenue').map(({ label, tab }) =>
      ({ label, href: analyticsHref(filters, { tab }), current: filters.tab === tab }))} />
    <main id="main" className="shell workspace-page analytics-page">
    <PageHeading title="Analytics"
      description={`${periodLabel(filters)} · India time${filters.tab === 'quizzes' ? '. Practice never counts toward grades, so it is shown on its own.' : ''}`} />
    <FilterBox key={analyticsHref(filters)} on={[filters.range !== '30', filters.course, filters.batch].filter(Boolean).length}>
      <Filters filters={filters} courses={courses.data ?? []} batches={batches?.data ?? []} />
    </FilterBox>
    {filters.invalid && <p className="notice" role="status">Choose a start and end date up to 400 days apart. Showing the last 30 days.</p>}
    {filters.tab === 'overview' && <Suspense fallback={<p className="hint analytics-now">Right now, whatever the filters: counting…</p>}>
      <RightNow client={client} />
    </Suspense>}
    <Suspense key={JSON.stringify([filters, page])} fallback={<p className="notice" role="status" data-route-loading>Counting…</p>}>
      <View client={client} filters={filters} page={page} />
    </Suspense>
    </main>
  </>
}

function Filters({ filters, courses, batches }) {
  return <Form prefetch={false} className="panel analytics-filters" action="/dashboard/analytics">
    {filters.tab !== 'overview' && <input type="hidden" name="tab" value={filters.tab} />}
    {filters.grain !== 'day' && <input type="hidden" name="grain" value={filters.grain} />}
    <label>Period<select name="range" defaultValue={filters.range}>
      {RANGES.map(range => <option key={range.value} value={range.value}>{range.label}</option>)}
    </select></label>
    <div className="analytics-dates">
      <label>From<input type="date" name="from" defaultValue={filters.from} /></label>
      <label>To<input type="date" name="to" defaultValue={filters.to} /></label>
    </div>
    <label>Course<select name="course" defaultValue={filters.course ?? ''}>
      <option value="">All courses</option>
      {courses.map(course => <option key={course.id} value={course.id}>{course.title}</option>)}
    </select></label>
    {filters.course && batches.length > 0 && <label>Batch<select name="batch" defaultValue={filters.batch ?? ''}>
      <option value="">All batches</option>
      {batches.map(batch => <option key={batch.id} value={batch.id}>{batch.name}</option>)}
    </select></label>}
    <button className="button">Show</button>
  </Form>
}

function Change({ value, points, label }) {
  if (value == null) return <span className="metric-change" data-trend="new">New this period</span>
  const trend = value > 0 ? 'up' : value < 0 ? 'down' : 'flat'
  const text = `${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(value)}${points ? ' pts' : '%'}`
  return <span className="metric-change" data-trend={trend}>
    <span aria-hidden="true">{trend === 'up' ? '↑' : trend === 'down' ? '↓' : '→'}</span> {text}
    <span className="sr-only"> compared with {label}</span>
  </span>
}

function Metrics({ items, previousLabel }) {
  return <dl className="analytics-metrics">
    {items.map(item => <div key={item.label}>
      <dt>{item.label}</dt>
      <dd>{item.value}</dd>
      <dd className="metric-foot">{item.change === undefined ? item.note : <Change value={item.change} points={item.points} label={previousLabel} />}</dd>
    </div>)}
  </dl>
}

function Panel({ title, id, csv, children, hint, wide }) {
  return <section className={`panel analytics-panel${wide ? ' wide' : ''}`} aria-labelledby={id}>
    <header><div><h2 id={id}>{title}</h2>{hint && <p className="hint">{hint}</p>}</div>
      {csv && <a className="button secondary small" href={csv} download><Icon name="download" />CSV</a>}
    </header>
    {children}
  </section>
}

// A table that becomes labelled cards on phones. Each cell carries its column name for the card view.
// Long tables show their first rows and keep the rest one tap away; the CSV always has every row.
function Table({ caption, columns, rows, empty = 'No data for this period', preview = 5 }) {
  if (!rows.length) return <p className="chart-empty"><span>{empty}</span></p>
  if (rows.length > preview + 2) return <>
    <Rows caption={caption} columns={columns} rows={rows.slice(0, preview)} />
    <details className="table-more">
      <summary>Show all {rows.length} rows</summary>
      <Rows caption={`${caption}, continued`} columns={columns} rows={rows.slice(preview)} />
    </details>
  </>
  return <Rows caption={caption} columns={columns} rows={rows} />
}

function Rows({ caption, columns, rows }) {
  return <div className="analytics-table-wrap">
    <table className="analytics-table">
      <caption className="sr-only">{caption}</caption>
      <thead><tr>{columns.map(column => <th key={column.label} scope="col" data-align={column.align}>{column.label}</th>)}</tr></thead>
      <tbody>{rows.map((row, index) => <tr key={row.key ?? index} data-flag={row.flag ? 'attention' : undefined}>
        {columns.map((column, cell) => cell === 0
          ? <th key={column.label} scope="row" data-label={column.label}>{column.render(row)}</th>
          : <td key={column.label} data-label={column.label} data-align={column.align} data-wide={column.wide}>{column.render(row)}</td>)}
      </tr>)}</tbody>
    </table>
  </div>
}

// Today's totals. They have no period, so the filters above never change them.
async function RightNow({ client }) {
  const [published, drafts, summary] = await Promise.all([
    client.from('courses').select('id', { count: 'exact', head: true }).eq('status', 'published'),
    client.from('courses').select('id', { count: 'exact', head: true }).eq('status', 'draft'),
    client.rpc('staff_learning_summary'),
  ])
  const items = [['Published courses', published.count], ['Draft courses', drafts.count],
    ['Learners with a course', summary.data?.active_learners], ['Certificates issued', summary.data?.certificates]]
  return <section className="hint analytics-now" aria-label="Right now">
    <strong>Right now, whatever the filters</strong>
    <dl>{items.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value == null ? '–' : count(value)}</dd></div>)}</dl>
  </section>
}

// The first failed call, as one plain message for the whole tab.
function failure(...results) {
  const failed = results.find(result => result.error)
  return failed && <p className="notice">Analytics could not be loaded. {failed.error.code === '22023' ? 'Check the filters and try again.' : 'Try again in a moment.'}</p>
}
const csvLink = filters => table => analyticsHref(filters, { table }, '/dashboard/analytics/export')

const learnerColumns = [
  { label: 'Learner', render: row => <Link className="row-link" href={`/dashboard/learners/${row.learner_id}`}>{row.learner_name}</Link> },
  { label: 'Course', wide: true, render: row => row.course_title },
  { label: 'Progress', align: 'end', render: row => <span className="analytics-progress"><meter min={0} max={100} value={Number(row.progress)} />{percent(row.progress)}</span> },
  { label: 'Last active', render: row => row.last_active ? dateInIndia(row.last_active) : 'Never' },
  { label: 'Quiz average', align: 'end', render: row => percent(row.quiz_average) },
  { label: 'Attendance', align: 'end', render: row => percent(row.attendance) },
  { label: 'Status', render: row => row.needs_attention
    ? <span className="status-chip" data-tone="warning">{row.failed_quiz ? 'Failed quiz' : 'Needs attention'}</span>
    : <span className="status-chip" data-tone="success">On track</span> },
]

async function Overview({ client, filters }) {
  const args = rpcFilters(filters)
  const [summary, trends, learners] = await Promise.all([
    client.rpc('analytics_summary', args),
    client.rpc('analytics_trends', args),
    client.rpc('analytics_learners', { ...args, row_limit: 5, row_offset: 0 }),
  ])
  const failed = failure(summary, trends, learners)
  if (failed) return failed
  const now = summary.data.current
  const before = summary.data.previous
  const previousLabel = `the previous ${filters.days} days`
  const enrolments = (trends.data.enrolments ?? []).map(day => ({ key: day.day, label: dayLabel(day.day), value: day.value }))
  const weeks = (trends.data.active_weeks ?? []).map(week =>
    ({ key: week.week, label: dayLabel(week.week), short: `Week of ${dayLabel(week.week)}`, value: week.value }))
  // The database lists learners who need attention first.
  const attention = (learners.data.rows ?? []).filter(row => row.needs_attention)
  return <>
    <Metrics previousLabel={previousLabel} items={[
      { label: 'Active learners', value: count(now.active_learners), change: change(now.active_learners, before.active_learners) },
      { label: 'New enrolments', value: count(now.new_enrolments), change: change(now.new_enrolments, before.new_enrolments) },
      { label: 'Lessons completed', value: count(now.lessons_completed), change: change(now.lessons_completed, before.lessons_completed) },
      { label: 'Course completions', value: count(now.course_completions), change: change(now.course_completions, before.course_completions) },
      { label: 'Average quiz score', value: percent(now.average_quiz_score), points: true,
        change: now.average_quiz_score == null ? undefined : change(now.average_quiz_score, before.average_quiz_score, { points: true }),
        note: 'No graded quizzes sent' },
      { label: 'Attendance rate', value: percent(now.attendance_rate), points: true,
        change: now.attendance_rate == null ? undefined : change(now.attendance_rate, before.attendance_rate, { points: true }),
        note: 'No live sessions marked' },
      { label: 'Practice rounds', value: count(now.practice_attempts), change: change(now.practice_attempts, before.practice_attempts) },
    ]} />
    <div className="analytics-grid">
      <Panel title="Enrolments over time" id="enrolments-title">
        <LineChart title="New enrolments per day" yLabel="Enrolments per day"
          fit points={enrolments} />
        <ChartNumbers rows={enrolments.filter(day => day.value > 0)} empty="Days without a new enrolment are left out." />
      </Panel>
      <Panel title="Active learners per week" id="active-title" hint="Weeks start on Monday.">
        <BarChart title="Active learners per week" yLabel="Learners"
          fit bars={weeks} />
        <ChartNumbers rows={weeks.map(week => ({ ...week, label: week.short }))} />
      </Panel>
    </div>
    <Panel wide title="Learners who need attention" id="attention-title"
      hint={`${count(learners.data.attention)} of ${count(learners.data.total)}: nothing done for 14 days, or a failed quiz with no attempts left.`}>
      <Table caption="Learners who need attention" empty="Nobody needs attention right now."
        rows={attention.map(row => ({ ...row, key: `${row.learner_id}:${row.course_id}`, flag: true }))}
        columns={learnerColumns.filter(column => ['Learner', 'Course', 'Progress', 'Last active', 'Status'].includes(column.label))} />
      {learners.data.total > 0 && <p><Link href={analyticsHref(filters, { tab: 'courses' }) + '#learners-title'}>See all learners</Link></p>}
    </Panel>
  </>
}

async function Courses({ client, filters, page }) {
  const args = rpcFilters(filters)
  const [trends, attendance, learners] = await Promise.all([
    client.rpc('analytics_trends', args),
    client.rpc('analytics_attendance', args),
    client.rpc('analytics_learners', { ...args, row_limit: 25, row_offset: (page - 1) * 25 }),
  ])
  const failed = failure(trends, attendance, learners)
  if (failed) return failed
  const csv = csvLink(filters)
  return <>
    <div className="analytics-grid">
      <Panel title="Course progress" id="funnel-title" hint="Learners with access, by how much of the course they have finished.">
        <StepBars title="Course progress funnel" steps={[
          { label: 'Enrolled', value: trends.data.funnel?.enrolled ?? 0 },
          { label: 'Started', value: trends.data.funnel?.started ?? 0 },
          { label: 'Halfway', value: trends.data.funnel?.halfway ?? 0 },
          { label: 'Completed', value: trends.data.funnel?.completed ?? 0 },
        ]} />
      </Panel>
      <Panel title="Lesson drop-off" id="dropoff-title"
        hint={filters.course ? 'How many learners opened each lesson, in course order.' : undefined}>
        {filters.course ? <StepBars title="Learners who reached each lesson" unit="learners"
          steps={(trends.data.dropoff ?? []).map(lesson => ({ key: lesson.lesson, label: lesson.title, value: lesson.reached }))} />
          : <p className="chart-empty"><span>Choose a course to see how far its learners get.</span></p>}
      </Panel>
    </div>
    <Panel wide title="Attendance" id="attendance-title" csv={csv('attendance')} hint="Live sessions that started in this period.">
      <Table caption="Attendance by live session" rows={(attendance.data ?? []).map(row => ({ ...row, key: row.lesson }))} columns={[
        { label: 'Session', render: row => <Link href={`/dashboard/courses/${row.course}/attendance/${row.lesson}`}>{row.title}</Link> },
        { label: 'Course', wide: true, render: row => row.course_title },
        { label: 'Started', render: row => whenInIndia(row.starts_at) },
        { label: 'Marked', align: 'end', render: row => count(row.marked) },
        { label: 'Present', align: 'end', render: row => count(row.present) },
        { label: 'Rate', align: 'end', render: row => percent(row.rate) },
      ]} />
    </Panel>
    <Panel wide title="Learners" id="learners-title" csv={csv('learners')}
      hint={`${count(learners.data.attention)} of ${count(learners.data.total)} need attention: nothing done for 14 days, or a failed quiz with no attempts left.`}>
      <Table caption="Learners" empty="No learners match these filters."
        rows={(learners.data.rows ?? []).map(row => ({ ...row, key: `${row.learner_id}:${row.course_id}`, flag: row.needs_attention }))} columns={learnerColumns} />
      <Paging path="/dashboard/analytics" filters={Object.fromEntries(new URLSearchParams(analyticsHref(filters).split('?')[1] ?? ''))}
        page={page} hasMore={page * 25 < Number(learners.data.total)} />
    </Panel>
  </>
}

async function Quizzes({ client, filters }) {
  const assessments = await client.rpc('analytics_assessments', rpcFilters(filters))
  const failed = failure(assessments)
  if (failed) return failed
  const csv = csvLink(filters)
  return <>
    <Panel wide title="Quizzes" id="quizzes-title" csv={csv('quizzes')} hint="Graded quizzes and surveys sent in this period.">
      <Table caption="Quizzes" rows={(assessments.data.quizzes ?? []).map(row => ({ ...row, key: row.quiz_id }))} columns={[
        { label: 'Quiz', render: row => <Link href={`/dashboard/courses/${row.course_id}/quiz/${row.quiz_id}?view=results`}>{row.quiz_title}</Link> },
        { label: 'Course', wide: true, render: row => row.course_title },
        { label: 'Attempts', align: 'end', render: row => count(row.attempts) },
        { label: 'Pass rate', align: 'end', render: row => percent(row.pass_rate) },
        { label: 'Average score', align: 'end', render: row => percent(row.average_score) },
        { label: 'Average time', align: 'end', render: row => duration(row.average_seconds) },
      ]} />
    </Panel>
    <Panel wide title="Hardest questions" id="hardest-title" csv={csv('hardest')} hint="Lowest share of correct answers. Only questions with 10 or more answers.">
      <Table caption="Hardest questions" empty="No question has 10 answers in this period yet."
        rows={(assessments.data.hardest ?? []).map(row => ({ ...row, key: row.question }))} columns={[
          { label: 'Question', render: row => <span className="analytics-prompt">{row.prompt}</span> },
          { label: 'Quiz', wide: true, render: row => row.quiz_title },
          { label: 'Answers', align: 'end', render: row => count(row.answered) },
          { label: 'Correct', align: 'end', render: row => percent(row.percent_correct) },
          { label: 'Edit', render: row => <Link href={row.course ? `/dashboard/courses/${row.course}/quiz/${row.quiz}?view=questions&question=${row.question}`
            : `/dashboard/practice/${row.quiz}?view=questions&question=${row.question}`}>Edit question</Link> },
        ]} />
    </Panel>
    <div className="analytics-grid">
      <Panel title="Practice by set" id="practice-sets-title" csv={csv('practice-sets')}>
        <Table caption="Practice by set" rows={(assessments.data.practice_sets ?? []).map(row => ({ ...row, key: row.quiz_id }))} columns={[
          { label: 'Set', render: row => <Link href={`/dashboard/practice/${row.quiz_id}?view=results`}>{row.quiz_title}</Link> },
          { label: 'Rounds', align: 'end', render: row => count(row.attempts) },
          { label: 'Accuracy', align: 'end', render: row => percent(row.accuracy) },
        ]} />
      </Panel>
      <Panel title="Practice by topic" id="practice-topics-title" csv={csv('practice-topics')}>
        <Table caption="Practice by topic" rows={(assessments.data.practice_topics ?? []).map(row => ({ ...row, key: row.topic }))} columns={[
          { label: 'Topic', render: row => row.topic },
          { label: 'Rounds', align: 'end', render: row => count(row.attempts) },
          { label: 'Accuracy', align: 'end', render: row => percent(row.accuracy) },
        ]} />
      </Panel>
    </div>
  </>
}

async function Revenue({ client, filters }) {
  const { data, error } = await client.rpc('analytics_revenue', { ...rpcFilters(filters), grain: filters.grain })
  if (error) return <p className="notice">Revenue could not be loaded. Try again in a moment.</p>
  const csv = csvLink(filters)
  const label = bucket => (filters.grain === 'month' ? monthLabel(bucket) : dayLabel(bucket))
  const payments = new URLSearchParams({ from: filters.from, to: filters.to, ...(filters.course ? { course: filters.course } : {}) })
  return <>
    <Metrics items={[
      { label: 'Collected', value: formatInr(data.gross), note: 'Bank transaction dates' },
      { label: 'Refunded', value: formatInr(data.refunds), note: 'Bank transaction dates' },
      { label: 'Net collections', value: formatInr(data.gross - data.refunds), note: 'Collected minus refunds' },
      { label: 'Paid orders', value: count(data.successful), note: `Average ${data.average_order == null ? '—' : formatInr(data.average_order)}` },
      { label: 'Pending payments', value: count(data.pending), note: 'Waiting for the bank' },
      { label: 'Failed payments', value: count(data.failed), note: `${count(data.cancelled)} cancelled` },
    ]} />
    <p className="hint analytics-match">These totals match the <Link href={`/dashboard/orders?${payments}`}>Payments page</Link> for the same dates and course.
      {filters.batch ? ' The batch filter narrows them further.' : ''}</p>
    <Panel wide title="Money collected" id="collected-title" csv={csv('revenue-series')}>
      <nav className="analytics-grain" aria-label="Group money collected by">
        {GRAINS.map(grain => <Link key={grain.value} href={analyticsHref(filters, { grain: grain.value })}
          aria-current={filters.grain === grain.value ? 'true' : undefined}>{grain.label}</Link>)}
      </nav>
      <BarChart title={`Money collected per ${filters.grain}`} yLabel="Collected (₹)" format={paise => formatInr(paise).replace(/\.00$/, '')}
        fit bars={(data.series ?? []).map(row => ({ key: row.bucket, label: label(row.bucket), value: row.gross }))} />
      <ChartNumbers rows={(data.series ?? []).filter(row => Number(row.gross) > 0)
        .map(row => ({ key: row.bucket, label: label(row.bucket), value: formatInr(row.gross) }))} />
    </Panel>
    <div className="analytics-grid">
      <Panel title="By course" id="revenue-course-title" csv={csv('revenue-courses')}>
        <Table caption="Revenue by course" rows={(data.courses ?? []).map(row => ({ ...row, key: row.course }))} columns={[
          { label: 'Course', render: row => row.title },
          { label: 'Collected', align: 'end', render: row => formatInr(row.gross) },
          { label: 'Refunded', align: 'end', render: row => formatInr(row.refunds) },
        ]} />
      </Panel>
      <Panel title="By coupon" id="revenue-coupon-title" csv={csv('revenue-coupons')} hint="Paid orders that used a coupon.">
        <Table caption="Revenue by coupon" empty="No coupons were used on paid orders in this period."
          rows={(data.coupons ?? []).map(row => ({ ...row, key: row.code }))} columns={[
            { label: 'Coupon', render: row => <code>{row.code}</code> },
            { label: 'Uses', align: 'end', render: row => count(row.uses) },
            { label: 'Discount given', align: 'end', render: row => formatInr(row.discount) },
          ]} />
      </Panel>
    </div>
  </>
}
