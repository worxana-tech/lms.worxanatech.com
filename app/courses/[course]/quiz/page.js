import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { isRecordId, requireLearnerSession } from '../../../../lib/course-access'
import { Icon } from '../../../icons'
import { LEARNER_KIND, stateLabel } from './quiz-labels'

export const metadata = { title: 'Quizzes' }

export default async function CourseQuizList({ params }) {
  const { course } = await params
  if (!isRecordId(course)) notFound()
  const { client } = await requireLearnerSession()
  const [record, list] = await Promise.all([
    client.from('courses').select('title').eq('id', course).maybeSingle(),
    client.rpc('learner_course_quizzes', { course }),
  ])
  if (list.error) throw new Error('Quizzes could not load')
  if (!record.data) notFound()
  const quizzes = list.data.filter(item => item.state !== 'unavailable')
  if (quizzes.length === 1) redirect(`/courses/${course}/quiz/${quizzes[0].id}`)
  return <main id="main" className="shell quiz-page">
    <p className="crumbs"><Link href={`/courses/${course}`}>Back to course</Link></p>
    <header className="quiz-head">
      <p className="subject">{record.data.title}</p>
      <h1>Quizzes</h1>
    </header>
    {quizzes.length === 0 ? <p className="notice">Quizzes will appear here when your trainer publishes them.</p>
      : <ul className="learner-quiz-list">{quizzes.map(item => {
        const label = stateLabel(item)
        return <li key={item.id}>
          <Link href={`/courses/${course}/quiz/${item.id}`} className="learner-quiz-row">
            <span className="quiz-admin-icon" aria-hidden="true"><Icon name="clipboard" /></span>
            <span className="quiz-admin-main">
              <strong>{item.title}</strong>
              <span className="quiz-admin-meta">
                {item.is_final && <span className="quiz-chip" data-tone="accent">Final assessment</span>}
                <span>{LEARNER_KIND[item.kind] ?? 'Quiz'}</span>
                {item.module_title && <span>· {item.module_title}</span>}
              </span>
            </span>
            {label && <span className="quiz-chip" data-tone={label.tone}>{label.text}</span>}
          </Link>
        </li>
      })}</ul>}
  </main>
}
