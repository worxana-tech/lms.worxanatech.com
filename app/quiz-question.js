'use client'

import { useRef, useState } from 'react'
import './quiz-cards.css'
import { pointsLabel } from '../lib/quiz-card'

export function QuizBanner({ title, instructions, points, minutes, category, children }) {
  const hue = Array.from(category || title).reduce((sum, c) => (sum * 31 + c.codePointAt(0)) % 360, 0)
  return (
    <section className="forms-banner panel" style={{ '--course-hue': hue }}>
      <h2>{title}</h2>
      {instructions && <p className="quiz-instructions">{instructions}</p>}
      <div className="forms-metadata">
        {points != null && <span>{pointsLabel(points)}</span>}
        {minutes && <span>{minutes} min time limit</span>}
        {children}
      </div>
    </section>
  )
}

export function QuizPicture({ src, number }) {
  const zoom = useRef(null)
  return (
    <>
      <button
        className="picture-button"
        type="button"
        aria-label={'Enlarge picture for question ' + number}
        onClick={() => zoom.current.showModal()}
      >
        <img className="question-image" src={src} alt={'Illustration for question ' + number} />
      </button>
      <dialog ref={zoom} className="picture-dialog" aria-label={'Question ' + number + ' picture'}>
        <button type="button" className="button secondary" onClick={() => zoom.current.close()}>
          Close picture
        </button>
        <img src={src} alt={'Illustration for question ' + number} />
      </dialog>
    </>
  )
}

export function QuestionBody({ question: q, number, answer, locked, note, choose, type, displayOnly }) {
  const multiple = q.kind === 'multiple'
  const [preview, setPreview] = useState(null)
  const selection = choose ? answer : preview
  const src = q.image_url || q.picture
  return (
    <>
      <legend tabIndex={-1}>
        {number}. {q.prompt}{' '}
        <small>
          ({Number(q.marks)} {Number(q.marks) === 1 ? 'point' : 'points'})
        </small>
      </legend>
      {src &&
        (displayOnly ? (
          <img className="question-image" src={src} alt={'Illustration for question ' + number} />
        ) : (
          <QuizPicture src={src} number={number} />
        ))}
      {choose && <input type="hidden" name={q.id + ':present'} value="1" />}
      {q.choices.length ? (
        <>
          <p className="quiz-help">{multiple ? 'Choose all that apply' : 'Choose one answer'}</p>
          <div className="quiz-choices">
            {q.choices.map((item, i) => {
              const value = item.value ?? i + 1
              const checked = Array.isArray(selection) && selection.includes(value)
              const right = note?.correct_choices?.includes(value)
              return (
                <label
                  className="inline-check quiz-choice"
                  key={value}
                  data-right={right || undefined}
                  data-wrong={
                    (note && checked && note.correct === false && note.correct_choices && !right) || undefined
                  }
                >
                  <input
                    name={q.id}
                    type={multiple ? 'checkbox' : 'radio'}
                    value={value}
                    checked={checked}
                    disabled={locked || displayOnly}
                    onChange={e =>
                      choose
                        ? choose(q, value, e.target.checked)
                        : setPreview(
                            multiple
                              ? checked
                                ? selection.filter(v => v !== value)
                                : [...(selection || []), value]
                              : [value]
                          )
                    }
                  />
                  <span className="choice-key" aria-hidden="true">
                    {q.kind === 'true_false' ? (i ? 'F' : 'T') : String.fromCharCode(65 + i)}
                  </span>
                  <span className="choice-text">{item.label ?? item}</span>
                </label>
              )
            })}
          </div>
        </>
      ) : (
        <label className="quiz-text-answer">
          Your answer
          {q.kind === 'number' ? (
            <input
              name={q.id}
              inputMode="decimal"
              autoComplete="off"
              value={selection ?? ''}
              disabled={locked || displayOnly}
              onChange={e => (type ? type(q, e.target.value) : setPreview(e.target.value))}
              maxLength={40}
            />
          ) : (
            <>
              <textarea
                name={q.id}
                rows={4}
                maxLength={2000}
                value={selection ?? ''}
                disabled={locked || displayOnly}
                onChange={e => (type ? type(q, e.target.value) : setPreview(e.target.value))}
              />
              <small className="hint">A trainer marks written answers.</small>
            </>
          )}
        </label>
      )}
    </>
  )
}
