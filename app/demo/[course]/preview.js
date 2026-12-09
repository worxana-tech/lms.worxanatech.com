'use client'

import { useState } from 'react'

export function LessonPreview({ course }) {
  const [lessonIndex, setLessonIndex] = useState(0)
  const [choice, setChoice] = useState(null)
  const [checked, setChecked] = useState(false)
  const [title, body] = course.lessons[lessonIndex]
  return <div className="preview-layout">
    <aside aria-label="Course outline" className="outline-panel">
      <h2>Course outline</h2>
      <ol>{course.lessons.map(([name], index) => <li key={name}>
        <button type="button" aria-pressed={index === lessonIndex} onClick={() => setLessonIndex(index)}>
          <span aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>{name}
        </button>
      </li>)}</ol>
    </aside>
    <div className="preview-panel">
      <section aria-live="polite">
        <p className="eyebrow">Lesson {lessonIndex + 1} of {course.lessons.length}</p>
        <h2>{title}</h2>
        <p>{body}</p>
      </section>
      <form className="knowledge-check" onSubmit={event => { event.preventDefault(); setChecked(true) }}>
        <h3>Try a knowledge check</h3>
        <fieldset>
          <legend>{course.question}</legend>
          {course.choices.map((label, index) => <label className="inline-check" key={label}>
            <input type="radio" name="answer" checked={choice === index}
              onChange={() => { setChoice(index); setChecked(false) }} /> {label}
          </label>)}
        </fieldset>
        <button className="button" disabled={choice === null} type="submit">Check answer</button>
        {checked && <p className="notice" role="status">{choice === course.answer
          ? `Correct. ${course.explanation}` : `Try again. ${course.explanation}`}</p>}
      </form>
    </div>
  </div>
}
