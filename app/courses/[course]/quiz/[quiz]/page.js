import { platformSettings } from '../../../../../lib/platform-settings'
import { Suspense, cache } from 'react'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { getAccountSession, isRecordId, requireLearnerSession } from '../../../../../lib/course-access'
import { dateTimeInIndia } from '../../../../../lib/dates'
import { loadQuizAttempt } from '../../../../../lib/quiz-attempt'
import { Icon } from '../../../../icons'
import { PageLoading } from '../../../../page-loading'
import { startQuiz, submitQuiz } from '../actions'
import { QuizBanner } from '../../../../quiz-question'
import { QuizPlayer } from '../quiz-player'
import { LEARNER_KIND, RESULT_TIMING, stateLabel, stateMessage, waitText } from '../quiz-labels'

const NOTICES = {
  submitted: 'Answers submitted.',
  changed: 'Your trainer changed this quiz while you were taking it, so that attempt could not be scored. Start again when you are ready.',
  'submit-error': 'Your attempt could not be submitted. Refresh the page to check it.',
  'start-error': 'The quiz could not start. Refresh the page to check whether it is open for you.',
}

const courseQuizzes = cache(async course => (await getAccountSession()).client.rpc('learner_course_quizzes', { course }))

export async function generateMetadata({ params }) {
  const { course, quiz } = await params
  const { user } = await getAccountSession()
  const list = user && isRecordId(course) ? await courseQuizzes(course) : null
  if (!list || list.error) return { title: 'Quiz' }
  return { title: list.data?.find(item => item.id === quiz && item.state !== 'unavailable')?.title ?? 'Page not found' }
}

export default async function LearnerQuiz({ params, searchParams }) {
  const { course, quiz: quizId } = await params
  if (!isRecordId(course) || !isRecordId(quizId)) notFound()
  const { client } = await requireLearnerSession()
  const list = await courseQuizzes(course)
  if (list.error) throw new Error('Quiz could not load')
  const quiz = list.data.find(item => item.id === quizId)
  if (!quiz || quiz.state === 'unavailable') notFound()
  return <Suspense fallback={<PageLoading label="Opening quiz…" />}>
    <QuizContent course={course} quizId={quizId} quiz={quiz} client={client} searchParams={searchParams} />
  </Suspense>
}

async function QuizContent({ course, quizId, quiz, client, searchParams }) {
  const inProgress = quiz.state === 'in_progress'
  const [{ brand }, { status }, history, attempt, banner] = await Promise.all([
    platformSettings(), searchParams, client.rpc('learner_quiz_results', { quiz: quizId }),
    inProgress ? loadQuizAttempt(client, quiz.sitting_id) : undefined,
    inProgress ? client.rpc('quiz_attempt_banner', { sitting: quiz.sitting_id }) : undefined,
  ])
  if (history.error) throw new Error('Quiz could not load')
  if (attempt?.error) throw new Error('Quiz attempt could not load')
  const label = stateLabel(quiz)
  const message = stateMessage(quiz)
  const rules = quiz.rules
  const showHistoryFirst = status === 'submitted' || status === 'expired'
  const results = !attempt && history.data.length > 0 && <AttemptHistory attempts={history.data} kind={quiz.kind} />
  return <main id="main" className="shell quiz-page">
    <p className="crumbs"><Link href={`/courses/${course}`}>Back to course</Link></p>
    {attempt ? <><h1 className="sr-only">{quiz.title}</h1>
      <QuizBanner title={quiz.title} instructions={quiz.instructions} category={banner?.data?.category} minutes={banner?.data?.minutes ?? rules?.time_limit_minutes}
        points={attempt.data.questions.length===attempt.data.question_count
          ? attempt.data.questions.reduce((n,q)=>n+Number(q.marks),0):banner?.data?.points} /></> : <header className="quiz-head">
      <p className="subject">{LEARNER_KIND[quiz.kind] ?? 'Quiz'}{quiz.module_title ? ` · ${quiz.module_title}` : ''}</p>
      <h1>{quiz.title}</h1>
      <ul className="quiz-facts">
        {label && quiz.state !== 'in_progress' && <li data-tone={label.tone}><strong>{label.text}</strong></li>}
        {rules?.pass_mode === 'percent' && <li>Pass mark <strong>{rules.pass_percent}%</strong></li>}
        {rules?.pass_mode === 'marks' && <li>Pass mark <strong>{Number(rules.pass_marks)} marks</strong></li>}
        <li><strong>{quiz.attempts_used}</strong> of {quiz.attempts_allowed} attempts used</li>
        {rules?.question_count > 0 && <li><strong>{rules.question_count}</strong> {rules.question_count === 1 ? 'question' : 'questions'}</li>}
        {rules?.time_limit_minutes && <li><strong>{rules.time_limit_minutes}</strong> min time limit</li>}
      </ul>
    </header>}
    {status === 'expired' && <p className="notice" role="status">Time ran out before your answers reached {brand.short}.</p>}
    {NOTICES[status] && <p className="notice" role="status">{NOTICES[status]}</p>}
    {showHistoryFirst && results}
    {attempt ? <QuizPlayer key={quiz.sitting_id} attempt={attempt.data}
      submitAction={submitQuiz.bind(null, course, quizId, quiz.sitting_id)} />
      : <>
        {(quiz.instructions || rules) && <section className="panel quiz-rules" aria-labelledby="rules-title">
          <h2 id="rules-title">Before you start</h2>
          {quiz.instructions && <p className="quiz-instructions">{quiz.instructions}</p>}
          {rules && <dl className="quiz-rule-list">
            <div><dt>Attempts</dt><dd>{rules.attempt_limit}{quiz.attempts_allowed > rules.attempt_limit ? ` (+${quiz.attempts_allowed - rules.attempt_limit} unlocked for you)` : ''}</dd></div>
            <div><dt>Wait between attempts</dt><dd>{waitText(rules.cooldown_minutes)}</dd></div>
            {rules.score_policy && <div><dt>Score that counts</dt><dd>{{ highest: 'Your highest', latest: 'Your latest', first: 'Your first' }[rules.score_policy]}</dd></div>}
            <div><dt>Results</dt><dd>{RESULT_TIMING[rules.result_timing]}</dd></div>
            <div><dt>Questions</dt><dd>{rules.navigation === 'forward' ? 'One at a time; you cannot go back' : 'You can move back and forth'}</dd></div>
            <div><dt>Time limit</dt><dd>{rules.time_limit_minutes ? `${rules.time_limit_minutes} minutes from when you start` : 'None'}</dd></div>
            {rules.negative_marking && <div><dt>Wrong answers</dt><dd>Lose {Math.round(Number(rules.negative_ratio) * 100)}% of the question’s marks; blank answers lose nothing</dd></div>}
            {rules.tab_warning && <div><dt>Leaving the page</dt><dd>Switching tabs or apps during the quiz is recorded for your trainer</dd></div>}
            {rules.opens_at && <div><dt>Opens</dt><dd>{dateTimeInIndia(rules.opens_at)} IST</dd></div>}
            {rules.closes_at && <div><dt>Closes</dt><dd>{dateTimeInIndia(rules.closes_at)} IST</dd></div>}
          </dl>}
        </section>}
        {message && <p className="notice" role="status">{message}</p>}
        {quiz.state === 'ready' && <form className="panel quiz-start" action={startQuiz.bind(null, course, quizId)}>
          {rules?.time_limit_minutes ? <p>The {rules.time_limit_minutes}-minute timer starts as soon as you begin. Keep this page open so your answers submit when time runs out.</p>
            : <p>Your answers save as you go. Submit when you are done.</p>}
          <button className="button"><Icon name="play" />{stateLabel(quiz)?.text}</button>
        </form>}
      </>}
    {!showHistoryFirst && results}
  </main>
}

function answerLabel(item) {
  if (Array.isArray(item.answer)) {
    if (!item.answer.length) return null
    return item.answer.map(value => item.choices?.[value - 1] ?? value).join(', ')
  }
  return typeof item.answer === 'string' && item.answer.trim() ? item.answer : null
}

function AttemptHistory({ attempts, kind }) {
  return <section className="quiz-history" aria-labelledby="history-title">
    <h2 id="history-title">{kind === 'survey' ? 'Your responses' : 'Your attempts'}</h2>
    <ul>{attempts.map(attempt => {
      const percent = attempt.percent === undefined || attempt.percent === null || attempt.status === 'pending_review' ? null
        : Math.round(Number(attempt.percent))
      return <li key={attempt.id} data-passed={attempt.passed || undefined}>
        {percent !== null && <span className="attempt-score" aria-hidden="true">{percent}%</span>}
        <strong>{!attempt.released ? 'Result pending'
          : attempt.status === 'pending_review' ? 'Waiting for marking'
            : kind === 'survey' ? 'Response recorded'
              : attempt.passed === true ? 'Passed' : attempt.passed === false ? 'Not passed yet' : 'Submitted'}
          {attempt.counted && attempts.length > 1 && kind !== 'survey' && <span className="quiz-chip" data-tone="accent">Counts</span>}</strong>
        {attempt.released && attempt.score !== undefined && <p>You scored {Number(attempt.score)} of {Number(attempt.max_score)} points
          {attempt.status === 'pending_review' ? ' so far; written answers are still being marked' : ''}</p>}
        {!attempt.released && <p>{attempt.release_at ? `Results appear on ${dateTimeInIndia(attempt.release_at)} IST.` : 'Results appear when your trainer releases them.'}</p>}
        <time dateTime={attempt.submitted_at}>{dateTimeInIndia(attempt.submitted_at)} IST</time>
        {attempt.questions?.length > 0 && <details><summary>Question by question</summary>
          <ol>{attempt.questions.map((item, index) => {
            const given = answerLabel(item)
            const correct = item.correct_choices?.length ? item.correct_choices.map(value => item.choices?.[value - 1]).join(', ')
              : item.number_answer ?? null
            return <li key={index} data-tone={item.pending ? 'pending' : item.correct ? 'good' : 'bad'}>
              <p>{item.prompt}</p>
              <strong>{item.pending ? 'Waiting for marking' : item.correct ? 'Correct' : 'Needs review'}
                {item.earned !== undefined && item.marks !== undefined && ` · ${Number(item.earned)} / ${Number(item.marks)}`}</strong>
              {given && <p className="hint">Your answer: {given}</p>}
              {correct !== null && !item.correct && <p className="hint">Correct answer: {String(correct)}</p>}
              {item.explanation && <p className="hint">{item.explanation}</p>}
              {item.feedback && <p className="hint">Trainer’s note: {item.feedback}</p>}
            </li>
          })}</ol>
        </details>}
      </li>
    })}</ul>
  </section>
}
