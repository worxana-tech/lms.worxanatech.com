import Link from 'next/link'
import { notFound } from 'next/navigation'
import { loadChecklist } from '../setup-checklist'
import { CourseEditorHeader } from '../editor-header'
import { courseTitle, loadCourse } from '../course-record'
import { isRecordId, requireCourseStaff } from '../../../../../lib/course-access'
import { Icon } from '../../../../icons'
import { SetupWizard } from '../../setup-wizard'
import { saveQuizSettings } from './actions'
import { KIND_LABELS, quizChecklist } from './quiz-rules'

const NOTICES = {
  invalid: 'Give the quiz a title of up to 150 characters.',
  'final-exists': 'This course already has a final assessment. Untick "final assessment" or change the other quiz first.',
  error: 'The quiz could not be created. Try again.',
  deleted: 'Quiz deleted.',
}

export async function generateMetadata({ params, searchParams }) {
  return courseTitle((await params).course, (await searchParams).view === 'create' ? 'Create a quiz' : 'Quizzes')
}

export default async function CourseQuizzes({ params, searchParams }) {
  const { course } = await params
  if (!isRecordId(course)) notFound()
  const { client, role } = await requireCourseStaff()
  const { status, view } = await searchParams
  const [record, quizzes, questions, queue, checklist, lessons] = await Promise.all([
    loadCourse(course),
    client.from('course_quizzes').select('*').eq('course_id', course).order('is_final').order('position').order('title'),
    client.from('quiz_questions').select('quiz_id,kind,correct_choices,number_answer,active').eq('course_id', course),
    client.rpc('staff_grading_queue'), loadChecklist(client, course),
    view === 'create' ? client.from('lessons').select('id,title,module_title').eq('course_id', course).order('position') : null,
  ])
  if (record.error || quizzes.error || questions.error) throw new Error('Quizzes could not load')
  if (!record.data) notFound()
  const waiting = (queue.data ?? []).filter(item => item.course_id === course).length
  if (view === 'create') return <main id="main" className="shell quiz-editor">
    <Link className="editor-parent" href={'/dashboard/courses/' + course + '/quiz'}>← {record.data.title}</Link>
    <header className="editor-title"><h1>Create a quiz</h1></header>
    <SetupWizard guided course={course} meta={{ kind: 'quiz', lessons: lessons.data ?? [], questionCount: 0, questionProblems: ['Add an active question.'] }}
      action={saveQuizSettings.bind(null, course)} />
  </main>
  return <main id="main" className="shell">
    <CourseEditorHeader record={record.data} role={role} active="quizzes" checklist={checklist} />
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
    <Link className="button" href={`/dashboard/courses/${course}/quiz?view=create`}><Icon name="plus" />Create quiz</Link>
  </main>
}
