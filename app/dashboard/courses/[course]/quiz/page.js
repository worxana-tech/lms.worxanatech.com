import Link from 'next/link'
import { notFound } from 'next/navigation'
import { loadChecklist } from '../setup-checklist'
import { CourseEditorHeader } from '../editor-header'
import { isRecordId, requireCourseStaff } from '../../../../../lib/course-access'
import { Icon } from '../../../../icons'
import { createQuiz } from './actions'
import { KIND_LABELS, quizChecklist } from './quiz-rules'

const NOTICES = {
  invalid: 'Give the quiz a title of up to 150 characters.',
  'final-exists': 'This course already has a final assessment. Untick "final assessment" or change the other quiz first.',
  error: 'The quiz could not be created. Try again.',
  deleted: 'Quiz deleted.',
}

export default async function CourseQuizzes({ params, searchParams }) {
  const { course } = await params
  if (!isRecordId(course)) notFound()
  const { client, role } = await requireCourseStaff()
  const { status } = await searchParams
  const [record, quizzes, questions, queue, checklist] = await Promise.all([
    client.from('courses').select('title,status').eq('id', course).maybeSingle(),
    client.from('course_quizzes').select('*').eq('course_id', course).order('is_final').order('position').order('title'),
    client.from('quiz_questions').select('quiz_id,kind,correct_choices,number_answer,active').eq('course_id', course),
    client.rpc('staff_grading_queue'), loadChecklist(client, course),
  ])
  if (record.error || quizzes.error || questions.error) throw new Error('Quizzes could not load')
  if (!record.data) notFound()
  const waiting = (queue.data ?? []).filter(item => item.course_id === course).length
  const hasFinal = quizzes.data.some(quiz => quiz.is_final)
  return <main id="main" className="shell">
    <CourseEditorHeader checklist={checklist} course={course} title={record.data.title} role={role} active="assessment" status={record.data.status} />
    {NOTICES[status] && <p className="notice" role="status">{NOTICES[status]}</p>}
    {waiting > 0 && <p className="notice quiz-marking-note" role="status">
      {waiting} written {waiting === 1 ? 'answer is' : 'answers are'} waiting to be marked.{' '}
      <Link href="/dashboard/marking">Open the marking queue</Link>
    </p>}
    <section className="panel editor-panel" aria-labelledby="quiz-list-title">
      <div className="quiz-list-head">
        <h2 id="quiz-list-title">Manage assessment</h2>
        <p className="hint">Each quiz has its own rules. Nothing is preset: a quiz can be published once every rule is chosen.</p>
      </div>
      {quizzes.data.length === 0 ? <p className="hint">No quizzes yet. Create the first one below.</p>
        : <ul className="quiz-admin-list">{quizzes.data.map(quiz => {
          const own = questions.data.filter(question => question.quiz_id === quiz.id)
          const open = quizChecklist(quiz, own).filter(item => !item.done).length
          const count = own.filter(question => question.active).length
          return <li key={quiz.id}>
            <Link href={`/dashboard/courses/${course}/quiz/${quiz.id}`} className="quiz-admin-row">
              <span className="quiz-admin-icon" aria-hidden="true"><Icon name="clipboard" /></span>
              <span className="quiz-admin-main">
                <strong>{quiz.title}</strong>
                <span className="quiz-admin-meta">
                  {quiz.is_final && <span className="quiz-chip" data-tone="accent">Final assessment</span>}
                  <span className="quiz-chip">{quiz.kind ? KIND_LABELS[quiz.kind] : 'Type not chosen'}</span>
                  <span>{count} {count === 1 ? 'question' : 'questions'}</span>
                  {quiz.module_title && <span>· {quiz.module_title}</span>}
                </span>
              </span>
              <span className="quiz-admin-state" data-state={quiz.published ? 'live' : open ? 'setup' : 'ready'}>
                {quiz.published ? 'Published' : open ? `${open} to set up` : 'Ready to publish'}
              </span>
            </Link>
          </li>
        })}</ul>}
    </section>
    <section className="panel editor-panel" aria-labelledby="new-quiz-title">
      <h2 id="new-quiz-title">Create a quiz</h2>
      <form action={createQuiz.bind(null, course)} className="quiz-create">
        <label>Quiz title<input name="title" required maxLength={150} placeholder="For example: Module 1 check" /></label>
        <label className="inline-check"><input name="final" type="checkbox" disabled={hasFinal} />
          {' '}Final assessment for this course{hasFinal ? ' (another quiz is already the final one)' : ''}</label>
        <button className="button"><Icon name="plus" />Create quiz</button>
      </form>
    </section>
  </main>
}
