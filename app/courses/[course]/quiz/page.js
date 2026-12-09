import { randomUUID } from 'node:crypto'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { isRecordId, requireLearnerSession } from '../../../../lib/course-access'
import { submitQuiz } from './actions'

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
  return <main id="main" className="shell">
    <p><Link href={`/courses/${course}`}>Back to course</Link></p>
    <h1>{quiz.title}</h1>
    <p>Pass mark {quiz.pass_percent}% · {attempts.data.length} of {quiz.attempt_limit} attempts used</p>
    {status === 'scored' && <p className="notice" role="status">Quiz scored. Your latest result is below.</p>}
    {status === 'error' && <p className="notice" role="status">Your attempt could not be submitted. Refresh to check available attempts.</p>}
    {quiz.questions.length > 0 && attempts.data.length < quiz.attempt_limit &&
      <form className="panel" action={submitQuiz.bind(null, course, randomUUID())}>
        {quiz.questions.map((question, index) => <fieldset key={question.id}>
          <legend>{index + 1}. {question.prompt}</legend>
          {question.choices.map((choice, choiceIndex) => <label className="inline-check" key={choiceIndex}>
            <input name={question.id} type={question.multiple ? 'checkbox' : 'radio'} value={choiceIndex + 1} />
            {choice}
          </label>)}
        </fieldset>)}
        <button className="button">Submit answers</button>
      </form>}
    {quiz.questions.length === 0 && <p className="notice">Questions will appear when Worxana adds them.</p>}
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
