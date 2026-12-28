import Link from 'next/link'
import { CoursePicture } from './course-picture'
import { levelName } from '../lib/course-level'

// One course in a list. The whole card opens the course.
export function CourseCard({ course, index, href }) {
  return <li className="training-card course-card" data-theme={course.theme || 'mint'} style={{ '--i': Math.min(index, 8) }}>
    <div className="course-card-art" data-art={index % 4}>
      <CoursePicture title={course.title} category={course.category} src={course.thumbnail} loading={index < 3 ? 'eager' : 'lazy'} />
      <span className="course-card-tag" title={course.category || undefined}>{course.category || 'Course'}</span>
    </div>
    <div className="course-card-body">
      <h3><Link className="stretched-link" href={href}>{course.title}</Link></h3>
      {course.summary && <p>{course.summary}</p>}
      <div className="card-footer">
        <span className="card-facts">{course.price && <strong>{course.price}</strong>}{course.duration && <span className="card-length">{course.duration}</span>}{course.level && <span>{levelName(course.level)}</span>}</span>
        <span className="card-go" aria-hidden="true"><svg viewBox="0 0 16 16"><path d="M5 11 11 5M6 5h5v5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg></span>
      </div>
    </div>
  </li>
}
