import Link from 'next/link'
import { notFound } from 'next/navigation'
import { isRecordId, requireLearnerSession } from '../../../../lib/course-access'
import { dateTimeInIndia } from '../../../../lib/dates'
import { loadQuizAttempt } from '../../../../lib/quiz-attempt'
import { PRACTICE } from '../../../../lib/quiz-scope'
import { Icon } from '../../../icons'
import { QuizBanner } from '../../../quiz-question'
import { QuizPlayer } from '../../../courses/[course]/quiz/quiz-player'
import { Builder } from '../../courses/[course]/quiz/builder'
import { SetupWizard } from '../../courses/setup-wizard'
import { questionProblems } from '../../courses/setup-fields'
import { practiceMeta } from '../../courses/setup-server'
import { deletePractice, grantPracticeRounds, practiseMissed, savePracticeSettings, submitPractice, unpublishPractice } from '../actions'
import { FEEDBACK, PracticeAction, duration } from '../parts'
import '../../../analytics.css'
import '../../../practice.css'

const STAFF_NOTICES = {
  saved: 'Changes saved.',
  error: 'The change could not be saved. Try again.',
  published: 'Practice set published. Learners who can use it see it in Practice now.',
  unpublished: 'Practice set unpublished. Learners cannot start new rounds until you publish it again.',
  granted: 'Extra rounds unlocked and the learner was notified.',
  'confirm-delete': 'Type the practice set title exactly to delete it.',
  'delete-blocked': 'Only practice sets that were never published can be deleted. Unpublish this set to hide it instead.',
}

const LEARNER_NOTICES = {
  'start-error': 'The round could not start. Refresh the page to check whether this set is open for you.',
  'submit-error': 'Your round could not be submitted. Refresh the page to check it.',
  changed: 'Your trainer changed this practice set during your round, so it could not be scored. Start a new round.',
  expired: 'Time ran out before your answers were sent. Start a new round when you are ready.',
}

export default async function PracticeSet({ params, searchParams }) {
  const { set } = await params
  if (!isRecordId(set)) notFound()
  const { client, role, user } = await requireLearnerSession()
  const query = await searchParams
  return ['admin', 'super_admin'].includes(role)
    ? <StaffPracticeSet client={client} set={set} actor={user.id} query={query} />
    : <LearnerPracticeSet client={client} set={set} query={query} />
}

async function StaffPracticeSet({ client, set, actor, query }) {
  const { status, view: rawView, resume, question: focus } = query
  const view = ['settings', 'questions', 'results'].includes(rawView) ? rawView : 'settings'
  const [record, questionResult, meta] = await Promise.all([
    client.from('course_quizzes').select('*').is('course_id', null).eq('id', set).maybeSingle(),
    client.from('quiz_questions').select('*').eq('quiz_id', set).order('position').order('id'),
    practiceMeta(client),
  ])
  if (record.error || questionResult.error || !meta) throw new Error('Practice set could not load')
  if (!record.data) notFound()
  const practice = record.data
  const questions = questionResult.data
  const base = `/dashboard/practice/${set}`
  return <main id="main" className="shell quiz-editor">
    <Link className="editor-parent" href="/dashboard/practice">← Practice</Link>
    {STAFF_NOTICES[status] && <p className="notice" role="status">{STAFF_NOTICES[status]}</p>}
    <header className="editor-title">
      <h1>{practice.title}</h1>
      <span className="quiz-chip" data-tone={practice.published ? 'good' : 'muted'}>{practice.published ? 'Published' : 'Draft'}</span>
      <div className="quiz-overview-actions">
        {practice.published && <form action={unpublishPractice.bind(null, set)}><button className="button secondary">Unpublish</button></form>}
      </div>
    </header>
    <nav className="quiz-tabs" aria-label="Practice set sections">
      {[['settings', 'Rules'], ['questions', view === 'questions' ? 'Questions' : `Questions (${questions.length})`], ['results', 'Rounds']].map(([key, label]) =>
        <Link key={key} href={key === 'settings' ? base : `${base}?view=${key}`} aria-current={view === key ? 'page' : undefined}>{label}</Link>)}
    </nav>
    {view === 'settings' && <>
      <SetupWizard record={practice} guided={resume === '1'}
        meta={{ kind: 'practice', ...meta, questionCount: questions.length, questionProblems: questionProblems(practice, questions) }}
        action={savePracticeSettings} />
      {!practice.first_published_at && <details className="quiz-delete">
        <summary>Delete this practice set</summary>
        <p className="hint">Only practice sets that were never published can be deleted. Type <strong>{practice.title}</strong> to confirm.</p>
        <form action={deletePractice.bind(null, set)} className="rule-row">
          <label>Practice set title<input name="confirm" autoComplete="off" /></label>
          <button className="button danger"><Icon name="trash" />Delete practice set</button>
        </form>
      </details>}
    </>}
    {view === 'questions' && <PracticeQuestions client={client} practice={practice} questions={questions} actor={actor} focus={focus} />}
    {view === 'results' && <PracticeRounds client={client} practice={practice} />}
  </main>
}

async function PracticeQuestions({ client, practice, questions, actor, focus }) {
  const paths = questions.map(question => question.image_path).filter(Boolean)
  const signed = paths.length ? (await client.storage.from('quiz-media').createSignedUrls(paths, 600)).data ?? [] : []
  const images = new Map(signed.filter(item => item.signedUrl).map(item => [item.path, item.signedUrl]))
  return <Builder course={PRACTICE} quiz={practice} actor={actor} category={practice.practice_topic} focus={focus}
    questions={questions.map(row => ({ ...row, picture: images.get(row.image_path) || null }))} />
}

async function PracticeRounds({ client, practice }) {
  const { data, error } = await client.rpc('staff_quiz_attempts', { quiz: practice.id })
  if (error) throw new Error('Rounds could not load')
  const learners = [...new Map(data.map(row => [row.learner_id, row])).values()]
  return <>
    <section className="panel editor-panel" aria-labelledby="rounds-title">
      <div className="quiz-list-head">
        <h2 id="rounds-title">Rounds</h2>
        <p className="hint">{data.length} finished · {learners.length} {learners.length === 1 ? 'learner' : 'learners'} ·{' '}
          {practice.unlimited_attempts ? 'unlimited rounds' : `${practice.attempt_limit ?? '—'} rounds each`}</p>
      </div>
      {data.length === 0 ? <p className="hint">No rounds yet.</p>
        : <div className="analytics-table-wrap"><table className="analytics-table practice-rounds-table">
          <thead><tr><th scope="col">Learner</th><th scope="col">Finished (IST)</th><th scope="col">Score</th></tr></thead>
          <tbody>{data.map(row => <tr key={row.id}>
            <th scope="row">{row.learner_name}
              {row.email && <small className="round-email" title={row.email} tabIndex={0}>
                {row.email.split('@')[0]}@<wbr />{row.email.split('@').slice(1).join('@')}</small>}</th>
            <td data-label="Finished (IST)">{dateTimeInIndia(row.submitted_at)}</td>
            <td data-label="Score">{`${Number(row.score ?? 0)} / ${Number(row.max_score ?? 0)} (${Number(row.percent ?? 0)}%)`}</td>
          </tr>)}</tbody>
        </table></div>}
    </section>
    {!practice.unlimited_attempts && learners.length > 0 && <section className="panel editor-panel" aria-labelledby="grant-title">
      <h2 id="grant-title">Unlock extra rounds</h2>
      <p className="hint">Adds rounds for one learner on top of the limit. The learner is notified.</p>
      <form action={grantPracticeRounds.bind(null, practice.id)} className="rule-row quiz-grant">
        <label>Learner<select name="learner" required defaultValue="">
          <option value="" disabled>Choose a learner</option>
          {learners.map(row => <option key={row.learner_id} value={row.learner_id}>{row.learner_name} · {row.email}</option>)}
        </select></label>
        <label>Extra rounds<input name="extra" type="number" min={1} max={20} defaultValue={1} required /></label>
        <button className="button">Unlock</button>
      </form>
    </section>}
  </>
}

async function LearnerPracticeSet({ client, set, query }) {
  const { status, round } = query
  const list = await client.rpc('learner_practice_sets')
  if (list.error) throw new Error('Practice could not load')
  const practice = list.data.find(item => item.id === set)
  if (!practice) notFound()
  if (isRecordId(round) && practice.state !== 'in_progress') {
    const result = await client.rpc('learner_practice_round', { sitting: round })
    if (result.error) throw new Error('Round could not load')
    if (result.data) return <RoundSummary practice={practice} round={result.data} />
  }
  const [attempt, banner] = practice.state === 'in_progress' ? await Promise.all([
    loadQuizAttempt(client, practice.sitting_id), client.rpc('quiz_attempt_banner', { sitting: practice.sitting_id }),
  ]) : []
  if (attempt?.error) throw new Error('Round could not load')
  return <main id="main" className="shell quiz-page practice-round">
    <p className="crumbs"><Link href="/dashboard/practice">Back to Practice</Link></p>
    {LEARNER_NOTICES[status] && <p className="notice" role="status">{LEARNER_NOTICES[status]}</p>}
    {attempt ? <>
      <h1 className="sr-only">{practice.title}</h1>
      <QuizBanner title={practice.title} instructions={practice.instructions} category={practice.topic}
        minutes={banner?.data?.minutes ?? practice.time_limit_minutes} points={banner?.data?.points}>
        <span>Practice · not graded</span>
      </QuizBanner>
      <QuizPlayer key={practice.sitting_id} attempt={attempt.data} submitAction={submitPractice.bind(null, set, practice.sitting_id)} />
    </> : <>
      <header className="quiz-head">
        <p className="subject">Practice · {practice.topic}</p>
        <h1>{practice.title}</h1>
        <ul className="quiz-facts">
          <li><strong>{practice.question_count}</strong> {practice.question_count === 1 ? 'question' : 'questions'} each round</li>
          <li>Feedback <strong>{FEEDBACK[practice.feedback]?.toLowerCase()}</strong></li>
          <li>{practice.time_limit_minutes ? <><strong>{practice.time_limit_minutes}</strong> min per round</> : 'No time limit'}</li>
          <li>{practice.unlimited ? 'Unlimited rounds' : <><strong>{practice.attempts_used}</strong> of {practice.attempts_allowed} rounds used</>}</li>
          {practice.best_percent != null && <li>Best score <strong>{Number(practice.best_percent)}%</strong></li>}
        </ul>
      </header>
      {practice.instructions && <section className="panel quiz-rules"><p className="quiz-instructions">{practice.instructions}</p></section>}
      <div className="practice-start"><PracticeAction set={practice} /></div>
    </>}
  </main>
}

function RoundSummary({ practice, round }) {
  const missed = round.questions.filter(question => !question.correct)
  return <main id="main" className="shell quiz-page practice-round">
    <p className="crumbs"><Link href="/dashboard/practice">Back to Practice</Link></p>
    <header className="quiz-head">
      <p className="subject">Practice · {practice.topic}</p>
      <h1>{practice.title}</h1>
    </header>
    <section className="panel practice-result" aria-labelledby="round-title">
      <h2 id="round-title">Round finished</h2>
      <dl className="practice-result-stats">
        <div><dt>Score</dt><dd>{Number(round.percent ?? 0)}%</dd></div>
        <div><dt>Correct</dt><dd>{round.correct_count} of {round.question_count}</dd></div>
        <div><dt>Time taken</dt><dd>{duration(round.seconds)}</dd></div>
      </dl>
      <div className="practice-result-actions">
        {missed.length > 0 && practice.state === 'ready' && <form action={practiseMissed.bind(null, practice.id, round.id)}>
          <button className="button"><Icon name="target" />Practise the ones I missed</button></form>}
        {practice.state === 'ready' && <PracticeAction set={{ ...practice, rounds: 1 }} />}
        {practice.state === 'no_attempts' && <p className="hint">You have used all your rounds for this set.</p>}
        <Link className="button secondary" href="/dashboard/practice">Back to Practice</Link>
      </div>
    </section>
    <section className="panel" aria-labelledby="missed-title">
      <h2 id="missed-title">{missed.length ? `Missed questions (${missed.length})` : 'You got every question right'}</h2>
      {missed.length > 0 && <ol className="practice-missed">{missed.map(question => <li key={question.id}>
        <p><strong>{question.prompt}</strong></p>
        <CorrectAnswer question={question} />
        {question.explanation && <p className="hint">{question.explanation}</p>}
      </li>)}</ol>}
    </section>
  </main>
}

function CorrectAnswer({ question }) {
  const choices = question.choices ?? []
  if (question.correct_choices?.length) return <p>Correct answer: <strong>{question.correct_choices.map(n => choices[n - 1]).filter(Boolean).join(', ')}</strong></p>
  if (question.number_answer != null) return <p>Correct answer: <strong>{String(question.number_answer)}</strong></p>
  return null
}
