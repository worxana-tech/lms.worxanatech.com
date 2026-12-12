'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Icon } from '../../../icons'

// One question per card. Every answer stays in the form (only hidden), so submitting,
// including the timer's automatic submit, always sends all selected answers.
// Without JavaScript all questions show as one list.
export function QuizStepper({ questions }) {
  const root = useRef(null)
  const [enhanced, setEnhanced] = useState(false)
  const [current, setCurrent] = useState(0)
  const [direction, setDirection] = useState('next')
  const [answered, setAnswered] = useState(() => new Set())
  const total = questions.length
  const last = current === total - 1
  useEffect(() => setEnhanced(true), [])
  const refresh = useCallback(() => {
    const form = root.current?.closest('form')
    if (!form) return
    const data = new FormData(form)
    setAnswered(new Set(questions.filter(question => data.has(question.id)).map(question => question.id)))
  }, [questions])
  const go = index => {
    const target = Math.max(0, Math.min(total - 1, index))
    setDirection(target < current ? 'back' : 'next')
    setCurrent(target)
    requestAnimationFrame(() => {
      const box = root.current
      if (!box) return
      box.querySelector('.quiz-card:not([hidden]) legend')?.focus({ preventScroll: true })
      const top = box.getBoundingClientRect().top
      if (top < 120) window.scrollTo({ top: top + window.scrollY - 150, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
    })
  }
  return <div className="quiz-stepper" ref={root} onChange={refresh} data-enhanced={enhanced || undefined}>
    {enhanced && total > 1 && <div className="quiz-progress">
      <p><strong>Question {current + 1}</strong> of {total}<span>{answered.size} answered</span></p>
      <div className="quiz-progress-bar" aria-hidden="true"><span style={{ inlineSize: `${((current + 1) / total) * 100}%` }} /></div>
    </div>}
    {questions.map((question, index) => <fieldset key={question.id} className="quiz-card" data-direction={direction}
      hidden={enhanced && index !== current}>
      <legend tabIndex={-1}><span className="quiz-number">Question {index + 1}</span>{question.prompt}</legend>
      <p className="quiz-help">{question.multiple ? 'Choose all that apply' : 'Choose one answer'}</p>
      <div className="quiz-choices">{question.choices.map((choice, choiceIndex) => <label className="inline-check quiz-choice" key={choiceIndex}>
        <input name={question.id} type={question.multiple ? 'checkbox' : 'radio'} value={choiceIndex + 1} />
        <span className="choice-key" aria-hidden="true">{String.fromCharCode(65 + choiceIndex)}</span>
        <span className="choice-text">{choice}</span>
      </label>)}</div>
    </fieldset>)}
    <div className="quiz-nav">
      {enhanced && total > 1 && <>
        <button type="button" className="button secondary quiz-back" onClick={() => go(current - 1)} disabled={current === 0}>
          <Icon name="chevronLeft" />Back
        </button>
        <div className="quiz-dots" role="group" aria-label="Jump to question">
          {questions.map((question, index) => <button key={question.id} type="button" onClick={() => go(index)}
            aria-label={`Question ${index + 1}${answered.has(question.id) ? ', answered' : ''}`} aria-current={index === current ? 'step' : undefined}
            data-answered={answered.has(question.id) || undefined} />)}
        </div>
      </>}
      {!enhanced || last || total <= 1 ? <button type="submit" className="button">Submit answers</button>
        : <button type="button" className="button" onClick={() => go(current + 1)}>Next<Icon name="chevronRight" /></button>}
    </div>
  </div>
}
