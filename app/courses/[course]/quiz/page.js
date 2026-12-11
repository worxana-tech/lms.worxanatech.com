import { randomUUID } from 'node:crypto'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { isRecordId, requireLearnerSession } from '../../../../lib/course-access'
import { startTimedQuiz, submitQuiz } from './actions'
import { QuizTimer } from './timer'

export default async function CourseQuiz({ params, searchParams }) {
  const { course } = await params
  if (!isRecordId(course)) notFound()
  const { client, user } = await requireLearnerSession()
  const [assessment, attempts] = await Promise.all([
    client.rpc('read_course_quiz', { course }),
    client.from('quiz_attempts').select('id,correct_count,question_count,passed,submitted_at,question_feedback').eq('course_id', course).eq('learner_id', user.id)
      .order('submitted_at', { ascending: false }),
  ])
  if (assessment.error || attempts.error) throw new Error('Quiz could not load')
  if (!assessment.data) notFound()
  const quiz = assessment.data
  const { status } = await searchParams
  const canStart = quiz.attempts_used < quiz.attempt_limit
  const answerFields = <>
    {quiz.questions.map((question, index) => <fieldset key={question.id}>
      <legend>{index + 1}. {question.prompt}</legend>
      {question.choices.map((choice, choiceIndex) => <label className="inline-check" key={choiceIndex}>
        <input name={question.id} type={question.multiple ? 'checkbox' : 'radio'} value={choiceIndex + 1} />
        {choice}
      </label>)}
    </fieldset>)}
    <button type="submit" className="button">Submit answers</button>
  </>
  return <main id="main" className="shell">
    <p className="crumbs"><Link href="/dashboard">My learning</Link> <span aria-hidden="true"> / </span> <Link href={`/courses/${course}`}>Course</Link></p>
    <h1>{quiz.title}</h1>
    <p>Pass mark {quiz.pass_percent}% · {quiz.attempts_used} of {quiz.attempt_limit} attempts used</p>
    {status === 'scored' && <p className="notice" role="status">Quiz scored. Your latest result is below.</p>}
    {status === 'error' && <p className="notice" role="status">Your attempt could not be submitted. Refresh to check available attempts.</p>}
    {status === 'expired' && <p className="notice" role="status">Time ran out before the answers reached Worxana.</p>}
    {quiz.time_limit_minutes && quiz.grace_pending && !quiz.sitting_id && <p className="notice" role="status">
      The last attempt’s submission window is closing. Refresh shortly to see the result or start again.
    </p>}
    {quiz.time_limit_minutes && !quiz.sitting_id && !quiz.grace_pending && canStart && <form className="panel" action={startTimedQuiz.bind(null, course)}>
      <p>You have {quiz.time_limit_minutes} {quiz.time_limit_minutes === 1 ? 'minute' : 'minutes'}. Keep this page open so your answers can submit when time runs out.</p>
      <button className="button">Start timed quiz</button>
    </form>}
    {quiz.questions.length > 0 && (quiz.sitting_id || (!quiz.time_limit_minutes && canStart)) &&
      <form className="panel" action={submitQuiz.bind(null, course, quiz.sitting_id ?? randomUUID())}>
        {quiz.sitting_id
          ? <QuizTimer key={quiz.sitting_id} expiresAt={quiz.expires_at}>{answerFields}</QuizTimer>
          : answerFields}
      </form>}
    {!quiz.sitting_id && !quiz.grace_pending && !canStart && <p className="notice">No attempts remain.</p>}
    {!quiz.time_limit_minutes && quiz.questions.length === 0 && <p className="notice">Questions will appear when Worxana adds them.</p>}
    {attempts.data.length > 0 && <section className="editor-panel">
      <h2>Attempt history</h2>
      <ul>{attempts.data.map(attempt => <li key={attempt.id}>
        <strong>{attempt.passed ? 'Passed' : 'Keep practising'}</strong>
        <p>{attempt.correct_count} of {attempt.question_count} correct</p>
        <time dateTime={attempt.submitted_at}>{attempt.submitted_at.slice(0, 10)}</time>
        {attempt.question_feedback?.length > 0 && <details><summary>Question feedback</summary>
          <ol>{attempt.question_feedback.map((question, index) => <li key={index}>
            <p>{question.prompt}</p><strong>{question.correct ? 'Correct' : 'Needs review'}</strong>
          </li>)}</ol>
        </details>}
      </li>)}</ul>
    </section>}
  </main>
}
