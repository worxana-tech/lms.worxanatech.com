import Link from 'next/link'
import { requireCourseStaff } from '../../../lib/course-access'
import { dateTimeInIndia } from '../../../lib/dates'
import { markAnswer } from './actions'

const NOTICES = {
  marked: 'Answer marked. The learner sees the result once every written answer in the attempt is marked and results are released.',
  invalid: 'Marks must be between 0 and the question’s marks, and feedback up to 2,000 characters.',
  error: 'The mark could not be saved. Try again.',
}

export const metadata = { title: 'Marking' }

export default async function MarkingQueue({ searchParams }) {
  const { client } = await requireCourseStaff()
  const { status } = await searchParams
  const { data, error } = await client.rpc('staff_grading_queue')
  if (error) throw new Error('Marking queue could not load')
  const groups = new Map()
  for (const item of data) {
    const key = item.attempt_id
    const group = groups.get(key) ?? { ...item, answers: [] }
    group.answers.push(item)
    groups.set(key, group)
  }
  return <main id="main" className="shell workspace-page">
    <header className="workspace-banner dashboard-heading">
      <h1>Marking</h1>
      <p>Written answers waiting for a mark, oldest first.</p>
    </header>
    {NOTICES[status] && <p className="notice" role="status">{NOTICES[status]}</p>}
    {groups.size === 0 ? <section className="panel editor-panel"><p className="hint">Nothing to mark. New written answers appear here when learners submit them.</p></section>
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
