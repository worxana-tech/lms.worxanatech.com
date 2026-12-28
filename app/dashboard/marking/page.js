import { PageHeading, EmptyState } from '../heading'
import Link from 'next/link'
import { requireCourseStaff } from '../../../lib/course-access'
import { dateTimeInIndia } from '../../../lib/dates'
import { heldQuizzes } from '../../../lib/staff-waiting'
import { releaseResults } from '../courses/[course]/quiz/actions'
import { markAnswer } from './actions'

const NOTICES = {
  marked: 'Answer marked. The learner sees the result once every written answer in the attempt is marked and results are released.',
  invalid: 'Marks must be between 0 and the question’s marks, and feedback up to 2,000 characters.',
  released: 'Results released. Learners who took the quiz can see them now.',
  'not-released': 'The results could not be released. Try again.',
  error: 'The mark could not be saved. Try again.',
}

export const metadata = { title: 'Marking' }

function ResultsToRelease({ quizzes, toMark }) {
  return <section className="results-to-release" id="results-to-release" aria-labelledby="release-list-title">
    <h2 id="release-list-title">Quiz results to release</h2>
    <ul className="marking-list">{quizzes.map(quiz => {
      const attempts = quiz.quiz_attempts[0].count
      const left = toMark.get(quiz.id) ?? 0
      return <li key={quiz.id} className="panel">
        <header className="marking-head">
          <div>
            <strong><Link href={`/dashboard/courses/${quiz.course_id}/quiz/${quiz.id}?view=results`}>{quiz.title}</Link></strong>
            <p className="hint">{quiz.course.title} · {attempts} {attempts === 1 ? 'attempt' : 'attempts'} · {left === 0 ? 'nothing left to mark' : `${left} ${left === 1 ? 'answer' : 'answers'} still to mark`}</p>
            {quiz.results_release_at && <p className="hint">Releases by itself on {dateTimeInIndia(quiz.results_release_at)} IST</p>}
          </div>
          <details className="release-once">
            <summary className="button secondary">Release results</summary>
            <form action={releaseResults.bind(null, quiz.course_id, quiz.id)}>
              <input type="hidden" name="from" value="marking" />
              <p>{left > 0 && <strong>{left === 1 ? '1 answer is' : `${left} answers are`} not marked yet. </strong>}Learners will see their results. This cannot be undone.</p>
              <button className="button">Yes, release now</button>
            </form>
          </details>
        </header>
      </li>
    })}</ul>
  </section>
}

export default async function MarkingQueue({ searchParams }) {
  const { client } = await requireCourseStaff()
  const { status } = await searchParams
  const [{ data, error }, held] = await Promise.all([
    client.rpc('staff_grading_queue'),
    heldQuizzes(client, 'id,title,course_id,results_release_at,course:courses!course_quizzes_course_id_fkey(title),quiz_attempts(count),taken:quiz_attempts!inner(id)')
      .limit(1, { referencedTable: 'taken' })
      .or('results_release_at.is.null,results_release_at.gt.' + new Date().toISOString())
      .order('results_release_at', { nullsFirst: true }).order('title').order('id'),
  ])
  const toMark = new Map()
  for (const item of data ?? []) toMark.set(item.quiz_id, (toMark.get(item.quiz_id) ?? 0) + 1)
  if (error) throw new Error('Marking queue could not load')
  const groups = new Map()
  for (const item of data) {
    const key = item.attempt_id
    const group = groups.get(key) ?? { ...item, answers: [] }
    group.answers.push(item)
    groups.set(key, group)
  }
  return <main id="main" className="shell workspace-page">
    <PageHeading section="Learners" title="Marking" description="Release quiz results and mark written answers." />
    {NOTICES[status] && <p className="notice" role="status">{NOTICES[status]}</p>}
    {held.error && <p className="notice" role="status">Quiz results to release could not be loaded. Try again in a moment.</p>}
    {held.data?.length > 0 && <ResultsToRelease quizzes={held.data} toMark={toMark} />}
    {held.data?.length > 0 && <h2>Answers to mark</h2>}
    {groups.size === 0 ? <EmptyState icon="pen" href="/dashboard/courses" action="Review courses">There are no answers waiting for a mark.</EmptyState>
      : <ul className="marking-list">{[...groups.values()].map(group => <li key={group.attempt_id} className="panel">
        <header className="marking-head">
          <div>
            <strong>{group.learner_name}</strong>
            <p className="hint"><Link href={`/dashboard/courses/${group.course_id}/quiz/${group.quiz_id}?view=results`}>{group.quiz_title}</Link> · {group.course_title}</p>
          </div>
          <time dateTime={group.submitted_at}>{dateTimeInIndia(group.submitted_at)} IST</time>
        </header>
        {group.answers.map(item => <form key={item.question_id} action={markAnswer.bind(null, item.attempt_id, item.question_id)} className="marking-item">
          <p className="marking-prompt">{item.prompt}</p>
          <blockquote className="marking-answer">{item.answer || <em>No answer given</em>}</blockquote>
          {item.model_answer && <details><summary>Model answer</summary><p>{item.model_answer}</p></details>}
          <div className="rule-row">
            <label>Marks (out of {Number(item.marks)})
              <input name="earned" type="number" min={0} max={Number(item.marks)} step="0.25" required /></label>
            <label>Feedback for the learner <span className="optional">optional</span>
              <input name="feedback" maxLength={2000} /></label>
          </div>
          <button className="button">Save mark</button>
        </form>)}
      </li>)}</ul>}
  </main>
}
