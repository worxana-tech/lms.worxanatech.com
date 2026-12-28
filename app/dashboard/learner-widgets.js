import { CoursePicture } from '../course-picture'
import Link from 'next/link'
import { levelName } from '../../lib/course-level'
import { Icon } from '../icons'
import { LinkPending } from '../navigation-feedback'

const IST = 'Asia/Kolkata'
const dayKey = new Intl.DateTimeFormat('en-CA', { timeZone: IST, year: 'numeric', month: '2-digit', day: '2-digit' })
const istHour = new Intl.DateTimeFormat('en-GB', { timeZone: IST, hour: 'numeric', hourCycle: 'h23' })
const longDay = new Intl.DateTimeFormat('en-IN', { timeZone: IST, weekday: 'long', day: 'numeric', month: 'long' })
const monthShort = new Intl.DateTimeFormat('en-IN', { timeZone: IST, month: 'short' })
const dayNumber = new Intl.DateTimeFormat('en-IN', { timeZone: IST, day: 'numeric' })
const weekday = new Intl.DateTimeFormat('en-IN', { timeZone: IST, weekday: 'long' })
const timeOnly = new Intl.DateTimeFormat('en-IN', { timeZone: IST, hour: 'numeric', minute: '2-digit' })
const shortDate = new Intl.DateTimeFormat('en-IN', { timeZone: IST, day: 'numeric', month: 'short', year: 'numeric' })

export const courseHref = id => '/courses/' + id

export function greeting(name, now = new Date()) {
  const hour = Number(istHour.format(now))
  const part = hour < 5 ? 'Good evening' : hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'
  const first = typeof name === 'string' ? name.trim().split(/\s+/)[0] : ''
  return { title: first ? `${part}, ${first}` : part, date: longDay.format(now) }
}

// Days with any lesson activity, keyed by IST calendar date.
export function activityDays(rows) {
  const counts = new Map()
  for (const row of rows ?? []) for (const stamp of [row.viewed_at, row.completed_at]) {
    if (!stamp) continue
    const key = dayKey.format(new Date(stamp))
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return counts
}

export function currentStreak(counts, now = new Date()) {
  let streak = 0
  const day = new Date(now)
  if (!counts.has(dayKey.format(day))) day.setUTCDate(day.getUTCDate() - 1)
  while (counts.has(dayKey.format(day))) { streak++; day.setUTCDate(day.getUTCDate() - 1) }
  return streak
}

export function ProgressRing({ value = 0, max = 1, size = 64, stroke = 7, label, children }) {
  const fraction = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0
  const radius = (size - stroke) / 2
  const circumference = 2 * Math.PI * radius
  return <span className="ring" style={{ '--ring-size': size + 'px' }} role="img" aria-label={label ?? `${Math.round(fraction * 100)}% complete`}>
    <svg viewBox={`0 0 ${size} ${size}`} width={size} height={size} aria-hidden="true">
      <circle className="ring-track" cx={size / 2} cy={size / 2} r={radius} strokeWidth={stroke} />
      <circle className="ring-value" cx={size / 2} cy={size / 2} r={radius} strokeWidth={stroke}
        strokeDasharray={circumference} strokeDashoffset={circumference * (1 - fraction)}
        style={{ '--ring-c': circumference }} transform={`rotate(-90 ${size / 2} ${size / 2})`} />
    </svg>
    <span className="ring-label" aria-hidden="true">{children ?? `${Math.round(fraction * 100)}%`}</span>
  </span>
}

export function SessionCard({ session, meetUrl, joinOpensAt, error }) {
  return <section className="panel dash-card session-card" aria-labelledby="session-title">
    <h2 id="session-title">Next live class</h2>
    {error ? <p className="hint" role="status">Live classes could not be loaded. <a className="text-action" href="/dashboard">Try again</a></p>
      : !session ? <p className="hint">No live class scheduled yet.</p>
      : <>
        <div className="session-when">
          <span className="calendar-chip" aria-hidden="true">
            <span>{monthShort.format(new Date(session.starts_at))}</span><strong>{dayNumber.format(new Date(session.starts_at))}</strong>
          </span>
          <div>
            {session.in_progress ? <p className="live-pill"><span className="live-dot" aria-hidden="true" />Live now</p>
              : <p className="session-day">{weekday.format(new Date(session.starts_at))} · {timeOnly.format(new Date(session.starts_at))} IST</p>}
            <h3>{session.title}</h3>
            <p className="hint">{session.course_title}</p>
          </div>
        </div>
        <div className="session-actions">
          {meetUrl && <a className="button" href={meetUrl} target="_blank" rel="noopener noreferrer"><Icon name="video" />Join on Meet</a>}
          {joinOpensAt && <p className="hint session-join-note"><Icon name="clock" />Join opens at {timeOnly.format(new Date(joinOpensAt))} IST</p>}
          <Link className="button secondary" href={`/courses/${session.course_id}/lessons/${session.id}`}>Open session</Link>
        </div>
      </>}
  </section>
}

export function StreakCard({ counts, streak, weeks = 20, now = new Date() }) {
  const today = new Date(now)
  const todayStart = new Date(dayKey.format(today) + 'T00:00:00Z')
  const todayIndex = todayStart.getUTCDay()
  const start = new Date(todayStart)
  start.setUTCDate(start.getUTCDate() - (weeks - 1) * 7 - todayIndex)
  const cells = []
  for (let index = 0; index < weeks * 7; index++) {
    const day = new Date(start)
    day.setUTCDate(start.getUTCDate() + index)
    const key = day.toISOString().slice(0, 10)
    const future = day > todayStart
    const count = counts.get(key) ?? 0
    cells.push({ key, future, level: future ? -1 : count === 0 ? 0 : count < 2 ? 1 : count < 4 ? 2 : count < 7 ? 3 : 4, count })
  }
  const activeDays = [...counts.keys()].filter(key => key >= cells[0].key).length
  return <section className="panel dash-card streak-card" aria-labelledby="streak-title">
    <div className="card-heading">
      <h2 id="streak-title">Learning streak</h2>
      <p className="streak-count"><Icon name="flame" /><strong>{streak}</strong> {streak === 1 ? 'day' : 'days'}</p>
    </div>
    <div className="heatmap" role="img" aria-label={`${activeDays} active ${activeDays === 1 ? 'day' : 'days'} in the last ${weeks} weeks`}>
      {cells.map(cell => <span key={cell.key} data-level={cell.level} title={cell.future ? undefined : `${cell.key}: ${cell.count} ${cell.count === 1 ? 'activity' : 'activities'}`} />)}
    </div>
    <p className="hint">{streak > 0 ? 'Keep it going: open a lesson today to extend your streak.' : 'Open any lesson today to start a new streak.'}</p>
  </section>
}

export function CourseTiles({ courses, thumbnails }) {
  return <ul className="course-tiles">{courses.map((course, index) => {
    const art = thumbnails?.get(course.course_id)
    const done = course.total_lessons > 0 && course.completed_lessons >= course.total_lessons
    return <li className="course-tile" key={course.course_id} style={{ '--i': index }}>
      <div className="course-tile-art" data-has-image={art?.thumbnail_url ? '' : undefined}>
        <CoursePicture title={course.title} category={art?.category} src={art?.thumbnail_url} />
        {art?.category && <span className="course-tile-tag">{art.category}</span>}
      </div>
      <div className="course-tile-body">
        <h3><Link className="transition-link stretched-link" href={courseHref(course.course_id)}>{course.title}<LinkPending /></Link></h3>
        <p className="hint">{done ? 'All lessons complete' : `${course.completed_lessons} of ${course.total_lessons} lessons complete`}</p>
        {course.quiz_pending && <p className="tile-flag"><Icon name="clipboard" />Assessment ready</p>}
      </div>
      <ProgressRing value={course.completed_lessons} max={course.total_lessons || 1} size={56} stroke={6}
        label={`${course.title}: ${course.completed_lessons} of ${course.total_lessons} lessons complete`} />
    </li>
  })}</ul>
}

export function CertificateGallery({ certificates }) {
  if (!certificates?.length) return <div className="cert-empty">
    <span className="cert-empty-badge" aria-hidden="true"><Icon name="award" /></span>
    <div><p>Finish a course to earn a certificate anyone can verify online. It will appear here.</p>
      <Link className="button secondary" href="/dashboard/learning">Go to my courses</Link></div>
  </div>
  return <ul className="cert-gallery">{certificates.map((certificate, index) => <li className="cert-card" key={certificate.id} style={{ '--i': index }}>
    <span className="cert-seal" aria-hidden="true"><Icon name="award" /></span>
    <p className="cert-kicker">Certificate of completion</p>
    <h3><Link className="stretched-link" href={'/dashboard/certificates/' + certificate.id}>{certificate.course_title}</Link></h3>
    {certificate.issued_at && <p className="hint">Issued {shortDate.format(new Date(certificate.issued_at))}
      {certificate.expires_at && (Date.parse(certificate.expires_at) <= Date.now()
        ? <> · <span className="cert-expired">Expired {shortDate.format(new Date(certificate.expires_at))}</span></>
        : <> · Valid until {shortDate.format(new Date(certificate.expires_at))}</>)}</p>}
  </li>)}</ul>
}

// Another card on the page may already hold the main button (an order that waits, say).
export function EmptyLearning({ suggestions, secondary = false }) {
  return <section className="panel dash-card empty-learning" aria-labelledby="empty-title">
    <div className="empty-art" aria-hidden="true">
      <span className="ea-card ea-back" />
      <span className="ea-card ea-mid" />
      <span className="ea-card ea-front"><span className="ea-ring" /><span className="ea-line" /><span className="ea-line short" /></span>
      <span className="ea-spark"><Icon name="sparkles" /></span>
    </div>
    <div className="empty-copy">
      <h2 id="empty-title">Find your first course</h2>
      <p>Pick a course to see your lessons, live classes and progress here.</p>
      <div className="actions">
        <Link className={secondary ? 'button secondary' : 'button'} href="/catalogue">Browse courses <Icon name="arrow" /></Link>
        <Link className="text-action" href="/practice/incident-triage">Try a free case</Link>
      </div>
    </div>
    {suggestions?.length > 0 && <div className="suggestions">
      <h3>Suggested for you</h3>
      <ul>{suggestions.map((course, index) => <li key={course.id} style={{ '--i': index }}>
        <Link className="stretched-link" href={courseHref(course.id)}>{course.title}</Link>
        <span className="hint">{[levelName(course.level), course.duration, course.price].filter(Boolean).join(' · ')}</span>
      </li>)}</ul>
    </div>}
  </section>
}
