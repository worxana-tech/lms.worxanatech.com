import Link from 'next/link'
import { SetupWizard } from '../../../setup-wizard'
import { questionProblems } from '../../../setup-fields'
import { notFound } from 'next/navigation'
import { isRecordId, requireCourseStaff } from '../../../../../../lib/course-access'
import { dateTimeInIndia } from '../../../../../../lib/dates'
import { Icon } from '../../../../../icons'
import {
  deleteQuiz, grantAttempts, releaseResults, saveQuizSettings, setFinalQuiz, setQuizPublished,
} from '../actions'
import { Builder } from '../builder'
import { RESULT_TIMING_LABELS, describeWait } from '../quiz-rules'

const NOTICES = {
  created: 'Quiz created. Choose its rules and add questions; it stays hidden from learners until you publish it.',
  saved: 'Changes saved.',
  invalid: 'Some values are outside the allowed range. Check the highlighted section and save again.',
  blocked: 'The quiz cannot be published yet. Finish the items in the setup checklist.',
  error: 'The change could not be saved. Try again.',
  published: 'Quiz published. Learners with access can now see it.',
  unpublished: 'Quiz unpublished. Learners cannot start new attempts until you publish it again.',
  locked: 'Unpublish the quiz before changing its questions.',
  removed: 'Question removed.',
  'invalid-image': 'Use a JPG, PNG, WebP or GIF image up to 2 MB.',
  released: 'Results released. Learners who attempted the quiz have been notified.',
  granted: 'Extra attempts granted and the learner has been notified.',
  'confirm-delete': 'Type the quiz title exactly to delete it.',
  'delete-blocked': 'Only quizzes that were never published can be deleted. Unpublish this quiz to hide it instead.',
}

export default async function QuizEditor({ params, searchParams }) {
  const { course, quiz: quizId } = await params
  if (!isRecordId(course) || !isRecordId(quizId)) notFound()
  const { client,user } = await requireCourseStaff()
  const { status, view: rawView, resume, question: focusQuestion } = await searchParams
  const view = ['settings', 'questions', 'results'].includes(rawView) ? rawView : 'settings'
  const [record, quizResult, questionResult, lessonResult] = await Promise.all([
    client.from('courses').select('title,status,category').eq('id', course).maybeSingle(),
    client.from('course_quizzes').select('*').eq('course_id', course).eq('id', quizId).maybeSingle(),
    client.from('quiz_questions').select('*').eq('quiz_id', quizId).order('position').order('id'),
    client.from('lessons').select('id,title,module_title,position').eq('course_id', course).order('position'),
  ])
  if (record.error || quizResult.error || questionResult.error || lessonResult.error) throw new Error('Quiz editor could not load')
  if (!record.data || !quizResult.data) notFound()
  const quiz = quizResult.data
  const questions = questionResult.data
  const base = `/dashboard/courses/${course}/quiz/${quizId}`
  return <main id="main" className="shell quiz-editor">
    <Link className="editor-parent" href={`/dashboard/courses/${course}/quiz`}>← {record.data.title}</Link>
    {NOTICES[status] && <p className="notice" role="status">{NOTICES[status]}</p>}
    <header className="editor-title">
      <h1 id="quiz-title">{quiz.title}</h1>
      <span className="quiz-chip" data-tone={quiz.published ? 'good' : 'muted'}>{quiz.published ? 'Published' : 'Draft'}</span>
      <div className="quiz-overview-actions">
        {quiz.published && <form action={setQuizPublished.bind(null, course, quizId, false)}><button className="button secondary">Unpublish</button></form>}
      </div>
    </header>
    <nav className="quiz-tabs" aria-label="Quiz sections">
      {[['settings', 'Rules'], ['questions', view === 'questions' ? 'Questions' : `Questions (${questions.length})`], ['results', 'Attempts and results']].map(([key, label]) =>
        <Link key={key} href={key === 'settings' ? base : `${base}?view=${key}`} aria-current={view === key ? 'page' : undefined}>{label}</Link>)}
    </nav>
    {view === 'settings' && <>
      <SetupWizard record={quiz} course={course} guided={resume === '1'}
        meta={{ kind: 'quiz', lessons: lessonResult.data, questionCount: questions.length, questionProblems: questionProblems(quiz, questions) }}
        action={saveQuizSettings.bind(null, course)} />
      <QuizSideForms course={course} quiz={quiz} />
    </>}
    {view === 'questions' && <QuestionsView actor={user.id} category={record.data.category} client={client} course={course} quiz={quiz} questions={questions} focus={focusQuestion} />}
    {view === 'results' && <ResultsView client={client} course={course} quiz={quiz} />}
  </main>
}

function FinalToggle({ quiz }) {
  return <p className="hint">{quiz.is_final ? 'This is the final assessment the certificate uses.' : 'This quiz is not the final assessment.'}{' '}
    <button className="text-button" form={`final-${quiz.id}`}>{quiz.is_final ? 'Stop using it as the final assessment' : 'Make it the final assessment'}</button>
  </p>
}

function DeleteQuiz({ quiz }) {
  return <details className="quiz-delete">
    <summary>Delete this quiz</summary>
    <p className="hint">Only quizzes that were never published can be deleted. Type <strong>{quiz.title}</strong> to confirm.</p>
    <label>Quiz title<input name="confirm" form={`delete-${quiz.id}`} autoComplete="off" /></label>
    <button className="button danger" form={`delete-${quiz.id}`}><Icon name="trash" />Delete quiz</button>
  </details>
}

function QuizSideForms({ course, quiz }) {
  return <>
    <FinalToggle quiz={quiz} />
    {!quiz.first_published_at && <DeleteQuiz quiz={quiz} />}
    <form id={`final-${quiz.id}`} action={setFinalQuiz.bind(null, course, quiz.id)} hidden>
      {!quiz.is_final && <input type="hidden" name="final" value="on" />}
    </form>
    <form id={`delete-${quiz.id}`} action={deleteQuiz.bind(null, course, quiz.id)} hidden />
  </>
}

async function QuestionsView({ actor,category,client, course, quiz, questions, focus }) {
  const paths = questions.map(question => question.image_path).filter(Boolean)
  const signed = paths.length ? (await client.storage.from('quiz-media').createSignedUrls(paths, 600)).data ?? [] : []
  const images = new Map(signed.filter(item => item.signedUrl).map(item => [item.path, item.signedUrl]))
  return <Builder course={course} quiz={quiz} actor={actor} category={category} focus={focus}
    questions={questions.map(row=>({...row,picture:images.get(row.image_path) || null}))} />
}

async function ResultsView({ client, course, quiz }) {
  const [attemptResult, enrolled] = await Promise.all([
    client.rpc('staff_quiz_attempts', { quiz: quiz.id }),
    client.from('course_enrolments').select('learner_id').eq('course_id', quiz.course_id).is('revoked_at', null).limit(500),
  ])
  const attempts = attemptResult.data ?? []
  const ids = [...new Set([...(enrolled.data ?? []).map(row => row.learner_id), ...attempts.map(attempt => attempt.learner_id)])]
  const people = ids.length ? (await client.rpc('staff_people', { ids })).data ?? [] : []
  const held = quiz.result_timing === 'release'
  const released = held && quiz.results_release_at && Date.parse(quiz.results_release_at) <= Date.now()
  return <>
    {held && <section className="panel editor-panel quiz-release" aria-labelledby="release-title">
      <h2 id="release-title">Results release</h2>
      {released ? <p>Released on {dateTimeInIndia(quiz.results_release_at)} IST. Learners can see their results.</p>
        : <>
          <p>Results are held. {quiz.results_release_at ? `They release automatically on ${dateTimeInIndia(quiz.results_release_at)} IST, or now:` : 'Learners see them after you release them.'}</p>
          <form action={releaseResults.bind(null, course, quiz.id)}><button className="button">Release results now</button></form>
        </>}
    </section>}
    {quiz.kind === 'survey' ? <SurveySummary attempts={attempts} /> : null}
    <section className="panel editor-panel" aria-labelledby="attempts-title">
      <div className="quiz-list-head">
        <h2 id="attempts-title">Attempts</h2>
        <p className="hint">{attempts.length} submitted · {quiz.attempt_limit ?? '—'} attempts allowed · {quiz.cooldown_minutes
          ? `${describeWait(quiz.cooldown_minutes)} between attempts` : 'no wait between attempts'} · results {quiz.result_timing
          ? RESULT_TIMING_LABELS[quiz.result_timing].toLowerCase() : 'not chosen'}</p>
      </div>
      {attempts.length === 0 ? <p className="hint">No attempts yet.</p>
        : <div className="table-scroll"><table className="quiz-attempts-table">
          <thead><tr><th scope="col">Learner</th><th scope="col">Submitted (IST)</th><th scope="col">Score</th><th scope="col">Result</th><th scope="col">Left the tab</th></tr></thead>
          <tbody>{attempts.map(attempt => <tr key={attempt.id}>
            <th scope="row">{attempt.learner_name}<small>{attempt.email}</small></th>
            <td>{dateTimeInIndia(attempt.submitted_at)}</td>
            <td>{quiz.kind === 'survey' ? '—' : `${Number(attempt.score ?? 0)} / ${Number(attempt.max_score ?? 0)} (${Number(attempt.percent ?? 0)}%)`}</td>
            <td><AttemptResult attempt={attempt} kind={quiz.kind} /></td>
            <td>{attempt.focus_losses ? `${attempt.focus_losses}×` : '—'}</td>
          </tr>)}</tbody>
        </table></div>}
    </section>
    <section className="panel editor-panel" aria-labelledby="grant-title">
      <h2 id="grant-title">Unlock extra attempts</h2>
      <p className="hint">Adds attempts for one learner on top of the quiz limit. The learner is notified.</p>
      {people.length === 0 ? <p className="hint">No learners have access to this course yet.</p>
        : <form action={grantAttempts.bind(null, course, quiz.id)} className="rule-row quiz-grant">
          <label>Learner<select name="learner" required defaultValue="">
            <option value="" disabled>Choose a learner</option>
            {people.map(person => <option key={person.id} value={person.id}>{person.full_name || person.email} · {person.email}</option>)}
          </select></label>
          <label>Extra attempts<input name="extra" type="number" min={1} max={20} defaultValue={1} required /></label>
          <button className="button">Unlock</button>
        </form>}
    </section>
  </>
}

function AttemptResult({ attempt, kind }) {
  if (attempt.status === 'pending_review') return <Link className="quiz-chip" data-tone="warn" href="/dashboard/marking">Waiting for marking</Link>
  if (kind === 'survey') return <span className="quiz-chip">Response</span>
  if (kind === 'practice') return <span className="quiz-chip">Practice</span>
  return <span className="quiz-chip" data-tone={attempt.passed ? 'good' : 'bad'}>{attempt.passed ? 'Passed' : 'Not passed'}</span>
}

function SurveySummary({ attempts }) {
  const questions = new Map()
  for (const attempt of attempts) {
    for (const [id, item] of Object.entries(attempt.results ?? {})) {
      const entry = questions.get(id) ?? { prompt: item.prompt, index: item.index, kind: item.kind, choices: item.choices ?? [], counts: [], texts: [] }
      if (Array.isArray(item.answer)) for (const value of item.answer) entry.counts[value - 1] = (entry.counts[value - 1] ?? 0) + 1
      else if (typeof item.answer === 'string' && item.answer) entry.texts.push(item.answer)
      questions.set(id, entry)
    }
  }
  const list = [...questions.values()].sort((a, b) => a.index - b.index)
  if (!list.length) return null
  return <section className="panel editor-panel" aria-labelledby="survey-title">
    <h2 id="survey-title">Survey responses</h2>
    <ol className="survey-summary">{list.map(entry => {
      const total = entry.counts.reduce((sum, value) => sum + (value ?? 0), 0)
      return <li key={entry.prompt + entry.index}>
        <p><strong>{entry.prompt}</strong></p>
        {entry.choices.length > 0 && <ul>{entry.choices.map((choice, index) => {
          const count = entry.counts[index] ?? 0
          return <li key={index} className="survey-bar">
            <span>{choice}</span><span className="survey-bar-track"><span style={{ inlineSize: `${total ? count / total * 100 : 0}%` }} /></span>
            <span>{count}</span>
          </li>
        })}</ul>}
        {entry.texts.length > 0 && <ul className="survey-texts">{entry.texts.slice(0, 50).map((value, index) => <li key={index}>{value}</li>)}</ul>}
      </li>
    })}</ol>
  </section>
}
