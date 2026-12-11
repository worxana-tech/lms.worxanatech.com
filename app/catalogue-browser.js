'use client'

import { useState } from 'react'
import Link from 'next/link'
import { RetryPage } from './navigation-feedback'

export function CatalogueBrowser({ courses, paths, initialPath, message, demo, showPractice = true }) {
  const [query, setQuery] = useState('')
  const [path, setPath] = useState(initialPath)
  const search = query.trim().toLowerCase()
  const filtered = courses.filter(course => (!path || course.path === path) &&
    [course.title, course.summary, course.level, course.category].some(value => value?.toLowerCase().includes(search)))

  return <section id="catalogue" className="catalogue-section" aria-labelledby="catalogue-title">
    <div className="section-title catalogue-heading">
      <h2 id="catalogue-title">Course catalogue</h2>
      {courses.length > 0 && <label className="catalogue-search">
        <span className="sr-only">Search courses</span>
        <input type="search" placeholder="Search courses" value={query} onChange={event => setQuery(event.target.value)} />
      </label>}
    </div>
    {demo && <div className="filter-row" aria-label="Filter by learning path">
      <button type="button" aria-pressed={!path} onClick={() => setPath('')}>All courses</button>
      {paths.map(item => <button key={item.id} type="button" aria-pressed={path === item.id}
        onClick={() => setPath(item.id)}>{item.title}</button>)}
    </div>}
    {courses.length > 0 && <p className="result-count" aria-live="polite">{filtered.length} {filtered.length === 1 ? 'course' : 'courses'}</p>}
    {filtered.length ? <ul className="catalogue-grid">{filtered.map(course =>
      <li className="training-card" key={course.id} data-theme={course.theme || 'mint'}>
        <div className="card-meta"><span title={course.category || undefined}>{course.category || 'Course'}</span>{course.level && <span>{course.level}</span>}</div>
        <h3><Link href={demo ? `/demo/${course.id}` : `/courses/${course.id}`}>{course.title}</Link></h3>
        {course.summary && <p>{course.summary}</p>}
        <div className="card-footer">
          <span className="card-facts">{course.price && <strong>{course.price}</strong>}{course.duration && <span>{course.duration}</span>}</span>
          <Link href={demo ? `/demo/${course.id}` : `/courses/${course.id}`} aria-label={`View course: ${course.title}`}>View course <span aria-hidden="true">↗</span></Link>
        </div>
      </li>
    )}</ul> : courses.length ? <div className="catalogue-empty">
      <p>No courses match your search or filter.</p>
      <button className="text-action" type="button" onClick={() => { setPath(''); setQuery('') }}>Clear filters</button>
    </div> : <div className="catalogue-empty">
      <p>{message || 'Courses will appear here as they are published.'}</p>
      <div className="catalogue-empty-actions">{message && <RetryPage />}{showPractice && <Link className="button" href="/practice/incident-triage">Try a free case</Link>}
        <Link href="/contact">Ask about upcoming training</Link></div>
    </div>}
  </section>
}
