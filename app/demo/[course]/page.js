import Link from 'next/link'
import { notFound } from 'next/navigation'
import { getDemoCourses, learningPaths } from '../../../lib/demo-courses'
import { LessonPreview } from './preview'

export const dynamic = 'force-dynamic'

export default async function DemoCourse({ params }) {
  const { course: slug } = await params
  const course = getDemoCourses().find(entry => entry.id === slug)
  if (!course) notFound()
  const path = learningPaths.find(item => item.id === course.path)
  return <main id="main" className="demo-course">
    <section className="course-banner">
      <div className="shell">
        <p><Link href="/#catalogue">← Back to catalogue</Link></p>
        <p className="eyebrow">Demo course · {path.title}</p>
        <h1>{course.title}</h1>
        <p className="course-blurb">{course.summary}</p>
        <p className="course-facts">{course.level} <span aria-hidden="true">•</span> {course.duration} <span aria-hidden="true">•</span> {course.lessons.length} lessons</p>
      </div>
    </section>
    <div className="shell demo-body">
      <section className="demo-outcomes" aria-labelledby="outcomes-title">
        <h2 id="outcomes-title">What you’ll learn</h2>
        <ul>{course.outcomes.map(outcome => <li key={outcome}>{outcome}</li>)}</ul>
      </section>
      <LessonPreview course={course} />
    </div>
  </main>
}
