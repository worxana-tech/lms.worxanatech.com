'use client'

import { useRef, useState } from 'react'
import Link from 'next/link'
import { RetryPage } from './navigation-feedback'
import { CourseCard } from './course-card'
import { courseLevels, levelName } from '../lib/course-level'

export function CatalogueBrowser({ courses, paths, initialPath, message, demo, onHome = false }) {
  const [query, setQuery] = useState('')
  const [path, setPath] = useState(initialPath)
  const [level, setLevel] = useState('')
  const searchBox = useRef(null)
  const levels = onHome ? [] : courseLevels.filter(item => courses.some(course => course.level?.toLowerCase() === item))
  const Heading = onHome ? 'h2' : 'h1'
  const search = query.trim().toLowerCase()
  const filtered = courses.filter(course => (!path || course.path === path) && (!level || course.level?.toLowerCase() === level) &&
    [course.title, course.summary, course.level, course.category].some(value => value?.toLowerCase().includes(search)))

  return <section id="catalogue" className="catalogue-section" aria-labelledby="catalogue-title">
    <div className="section-title catalogue-heading">
      <Heading id="catalogue-title">{onHome ? 'Course catalogue' : 'Courses'}</Heading>
      {courses.length > 0 && <label className="catalogue-search">
        <span className="sr-only">Search courses</span>
        <input ref={searchBox} type="search" placeholder="Search courses" value={query} onChange={event => setQuery(event.target.value)} />
      </label>}
      {levels.length > 1 && <div className="filter-row level-row" role="group" aria-label="Filter by level">
        {['', ...levels].map(item => <button key={item} type="button" aria-pressed={level === item}
          onClick={() => setLevel(item)}>{levelName(item) || 'All'}</button>)}
      </div>}
    </div>
    {demo && <div className="filter-row" aria-label="Filter by learning path">
      <button type="button" aria-pressed={!path} onClick={() => setPath('')}>All courses</button>
      {paths.map(item => <button key={item.id} type="button" aria-pressed={path === item.id}
        onClick={() => setPath(item.id)}>{item.title}</button>)}
    </div>}
    {courses.length > 0 && <p className="result-count" aria-live="polite">{filtered.length} {filtered.length === 1 ? 'course' : 'courses'}</p>}
    {filtered.length ? <div className="course-list"><ul className="catalogue-grid course-cards">
      {filtered.map((course, index) => <CourseCard key={course.id} course={course} index={index} href={demo ? `/demo/${course.id}` : `/courses/${course.id}`} />)}
    </ul></div> : courses.length ? <div className="catalogue-empty">
      <p>No courses match your search or filter.</p>
      <button className="text-action" type="button" onClick={() => { setPath(''); setLevel(''); setQuery(''); searchBox.current?.focus() }}>Clear filters</button>
    </div> : <div className="catalogue-empty">
      <p>{message || 'Courses will appear here as they are published.'}</p>
      <div className="catalogue-empty-actions">{message && <RetryPage />}{!onHome && <Link className="button" href="/practice/incident-triage">Try a free case</Link>}
        <Link href="/contact">Ask about upcoming training</Link></div>
    </div>}
  </section>
}
