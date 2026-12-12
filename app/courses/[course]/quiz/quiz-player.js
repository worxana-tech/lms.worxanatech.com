'use client'

import { useCallback, useEffect, useRef, useState, useTransition } from 'react'
import { useFormStatus } from 'react-dom'
import { Icon } from '../../../icons'
import { quizDeadline, quizSecondsLeft, submitExpiredQuiz } from '../../../../lib/quiz-clock'
import { nextQuestion, recordFocusLoss, saveAnswer } from './actions'

const CHOICE_KINDS = new Set(['single', 'multiple', 'true_false'])
const isAnswered = (question, answer) => CHOICE_KINDS.has(question.kind) ? Array.isArray(answer) && answer.length > 0
  : typeof answer === 'string' && answer.trim() !== ''
const letter = index => String.fromCharCode(65 + index)

// Syncs with the server clock; controls stay locked until the remaining time is known.
function useQuizClock(expiresAt, form, submitted) {
  const [seconds, setSeconds] = useState(null)
  const [unavailable, setUnavailable] = useState(false)
  useEffect(() => {
    if (!expiresAt || !Number.isFinite(Date.parse(expiresAt))) return
    const lifecycle = new AbortController()
    let deadline = null
    let syncing = false
    let retryAt = 0
    const update = () => {
      if (submitted.current || deadline === null) return
      const left = quizSecondsLeft(deadline, performance.now())
      setSeconds(left)
      if (left === 0 && form.current) submitExpiredQuiz(form.current, submitted)
    }
    async function sync() {
      if (syncing || submitted.current) return
      syncing = true
      const sentAt = performance.now()
      try {
        const response = await fetch('/api/quiz-clock', { cache: 'no-store', signal: AbortSignal.any([lifecycle.signal, AbortSignal.timeout(5000)]) })
        const receivedAt = performance.now()
        if (!response.ok) throw new Error('Quiz clock unavailable')
        const { now } = await response.json()
        if (lifecycle.signal.aborted) return
        const sample = quizDeadline(expiresAt, now, sentAt, receivedAt)
        deadline = Math.min(deadline ?? sample, sample)
        setUnavailable(false)
        update()
      } catch {
        if (!lifecycle.signal.aborted && deadline === null) setUnavailable(true)
        retryAt = performance.now() + 2000
      } finally {
        syncing = false
      }
    }
    const interval = setInterval(() => {
      update()
      if (deadline === null && performance.now() >= retryAt) sync()
    }, 200)
    const resume = () => {
      if (document.visibilityState !== 'visible') return
      update()
      sync()
    }
    sync()
    document.addEventListener('visibilitychange', resume)
    window.addEventListener('pageshow', resume)
    return () => {
      lifecycle.abort()
      clearInterval(interval)
      document.removeEventListener('visibilitychange', resume)
      window.removeEventListener('pageshow', resume)
    }
  }, [expiresAt, form, submitted])
  return { seconds, unavailable }
}

function SubmitButton({ disabled, label = 'Submit answers' }) {
  const { pending } = useFormStatus()
  return <button type="submit" className="button" disabled={disabled || pending}>{pending ? 'Submitting…' : label}</button>
}

export function QuizPlayer({ attempt: initial, submitAction }) {
  const form = useRef(null)
  const submitted = useRef(false)
  const root = useRef(null)
  const timers = useRef(new Map())
  const [attempt, setAttempt] = useState(initial)
  const [answers, setAnswers] = useState(() => Object.fromEntries(initial.questions.map(question => [question.id, question.answer ?? null])))
  const [feedback, setFeedback] = useState(() => Object.fromEntries(initial.questions.filter(question => question.feedback).map(question => [question.id, question.feedback])))
  const [locked, setLocked] = useState(() => new Set(initial.questions.filter(question => question.locked).map(question => question.id)))
  const [enhanced, setEnhanced] = useState(false)
  const [current, setCurrent] = useState(0)
  const [direction, setDirection] = useState('next')
  const [problem, setProblem] = useState('')
  const [saving, startSaving] = useTransition()
  const [confirming, setConfirming] = useState(false)
  const [leftTab, setLeftTab] = useState(0)
  const timed = Boolean(attempt.expires_at)
  const { seconds, unavailable } = useQuizClock(attempt.expires_at, form, submitted)
  const clockLocked = timed && (seconds === null || seconds === 0)
  const forward = attempt.navigation === 'forward'
  const instant = attempt.result_timing === 'instant'
  const questions = attempt.questions
  const total = attempt.question_count
  const visibleIndex = forward ? questions.length - 1 : current
  const unanswered = questions.filter(question => !isAnswered(question, answers[question.id])).length

  useEffect(() => setEnhanced(true), [])

  useEffect(() => {
    if (!attempt.tab_warning) return
    const onHide = () => {
      if (document.visibilityState !== 'hidden' || submitted.current) return
      setLeftTab(count => count + 1)
      recordFocusLoss(attempt.sitting_id).catch(() => {})
    }
    document.addEventListener('visibilitychange', onHide)
    return () => document.removeEventListener('visibilitychange', onHide)
  }, [attempt.tab_warning, attempt.sitting_id])

  const persist = useCallback((question, answer) => {
    if (instant) return
    clearTimeout(timers.current.get(question.id))
    const run = () => startSaving(async () => {
      const result = await saveAnswer(attempt.sitting_id, question.id, answer).catch(() => ({ error: 'Your answer could not be saved. Check your connection.' }))
      setProblem(result.error && result.error !== 'invalid' ? result.error : '')
    })
    if (CHOICE_KINDS.has(question.kind)) run()
    else timers.current.set(question.id, setTimeout(run, 700))
  }, [attempt.sitting_id, instant])

  function choose(question, value, checked) {
    const before = Array.isArray(answers[question.id]) ? answers[question.id] : []
    const answer = question.kind === 'multiple'
      ? (checked ? [...new Set([...before, value])] : before.filter(item => item !== value)).sort((a, b) => a - b)
      : [value]
    setAnswers(state => ({ ...state, [question.id]: answer }))
    persist(question, answer)
  }

  function type(question, value) {
    setAnswers(state => ({ ...state, [question.id]: value }))
    persist(question, value)
  }

  function check(question) {
    const answer = answers[question.id]
    if (!isAnswered(question, answer)) return
    startSaving(async () => {
      const result = await saveAnswer(attempt.sitting_id, question.id, answer).catch(() => ({ error: 'Your answer could not be checked. Check your connection.' }))
      if (result.error) return setProblem(result.error === 'invalid' ? 'Check your answer and try again.' : result.error)
      setProblem('')
      setFeedback(state => ({ ...state, [question.id]: result.feedback }))
      if (!attempt.instant_retry) setLocked(state => new Set(state).add(question.id))
    })
  }

  function advance(question) {
    startSaving(async () => {
      const answer = answers[question.id]
      const result = !instant && isAnswered(question, answer)
        ? await saveAnswer(attempt.sitting_id, question.id, answer, true)
        : await nextQuestion(attempt.sitting_id)
      if (result.error || !result.attempt) return setProblem(result.error && result.error !== 'invalid' ? result.error : 'The next question could not load. Try again.')
      setProblem('')
      setAttempt(result.attempt)
      setLocked(new Set(result.attempt.questions.filter(item => item.locked).map(item => item.id)))
      setAnswers(state => ({ ...Object.fromEntries(result.attempt.questions.map(item => [item.id, item.answer ?? null])), ...state }))
      setDirection('next')
      requestAnimationFrame(() => root.current?.querySelector('.quiz-card:not([hidden]) legend')?.focus({ preventScroll: true }))
    })
  }

  function go(index) {
    const target = Math.max(0, Math.min(questions.length - 1, index))
    setDirection(target < current ? 'back' : 'next')
    setCurrent(target)
    setConfirming(false)
    requestAnimationFrame(() => {
      const box = root.current
      if (!box) return
      box.querySelector('.quiz-card:not([hidden]) legend')?.focus({ preventScroll: true })
      const top = box.getBoundingClientRect().top
      if (top < 120) window.scrollTo({ top: top + window.scrollY - 150, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
    })
  }

  function onSubmit(event) {
    if (submitted.current) return
    if (enhanced && !confirming && unanswered > 0 && !(timed && seconds === 0)) {
      event.preventDefault()
      setConfirming(true)
      return
    }
    for (const timer of timers.current.values()) clearTimeout(timer)
    submitted.current = true
  }

  const lastFree = !forward && current === questions.length - 1
  const lastForward = forward && attempt.current_index >= total - 1
  const showSubmit = !enhanced || questions.length <= 1 || lastFree || lastForward

  return <form ref={form} action={submitAction} onSubmit={onSubmit} className="quiz-form">
    {timed && <p role="timer" aria-live="off" data-low={seconds !== null && seconds <= 60 || undefined}>
      <Icon name="clock" />{seconds === null ? 'Checking time remaining…' : seconds === 0 ? 'Time is up'
        : `Time remaining ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`}
    </p>}
    {timed && unavailable && <p role="status" className="notice">The timer is reconnecting. Answers unlock when the clock is available.</p>}
    {timed && seconds === 0 && <p role="status" className="notice">Submitting your answers…</p>}
    {leftTab > 0 && <p role="alert" className="notice quiz-tab-warning">
      You left the quiz tab {leftTab === 1 ? 'once' : `${leftTab} times`}. Your trainer can see this. Stay on this page until you submit.
    </p>}
    {problem && <p role="alert" className="notice">{problem}</p>}
    <fieldset className="timed-quiz-answers" aria-label="Quiz answers" disabled={clockLocked}>
      <div className="quiz-stepper" ref={root} data-enhanced={enhanced || undefined}>
        {enhanced && total > 1 && <div className="quiz-progress">
          <p><strong>Question {visibleIndex + 1}</strong> of {total}
            <span>{forward ? (forward && instant ? 'Check each answer, then move on' : 'One question at a time')
              : `${questions.length - unanswered} answered`}{saving ? ' · Saving…' : ''}</span></p>
          <div className="quiz-progress-bar" aria-hidden="true"><span style={{ inlineSize: `${((visibleIndex + 1) / total) * 100}%` }} /></div>
        </div>}
        {questions.map((question, index) => {
          const answer = answers[question.id]
          const isLocked = locked.has(question.id)
          const note = feedback[question.id]
          const hidden = enhanced && index !== visibleIndex
          return <fieldset key={question.id} className="quiz-card" data-direction={direction} hidden={hidden || (!enhanced && forward && index !== visibleIndex)}>
            <legend tabIndex={-1}>
              <span className="quiz-number">Question {question.index + 1}{Number(question.marks) !== 1 && ` · ${Number(question.marks)} marks`}</span>
              {question.prompt}
            </legend>
            {question.image_url && <img className="question-image" src={question.image_url} alt={`Illustration for question ${question.index + 1}`} />}
            <input type="hidden" name={`${question.id}:present`} value="1" />
            {CHOICE_KINDS.has(question.kind) ? <>
              <p className="quiz-help">{question.kind === 'multiple' ? 'Choose all that apply' : 'Choose one answer'}</p>
              <div className="quiz-choices">{question.choices.map((choice, choiceIndex) => {
                const checked = Array.isArray(answer) && answer.includes(choice.value)
                const right = note?.correct_choices?.includes(choice.value)
                return <label className="inline-check quiz-choice" key={choice.value} data-right={right || undefined}
                  data-wrong={note && checked && note.correct === false && note.correct_choices && !right || undefined}>
                  <input name={question.id} type={question.kind === 'multiple' ? 'checkbox' : 'radio'} value={choice.value}
                    checked={checked} disabled={isLocked} onChange={event => choose(question, choice.value, event.target.checked)} />
                  <span className="choice-key" aria-hidden="true">{question.kind === 'true_false' ? (choiceIndex === 0 ? 'T' : 'F') : letter(choiceIndex)}</span>
                  <span className="choice-text">{choice.label}</span>
                </label>
              })}</div>
            </> : question.kind === 'number' ? <label className="quiz-text-answer">Your answer
              <input name={question.id} inputMode="decimal" autoComplete="off" value={answer ?? ''} disabled={isLocked}
                onChange={event => type(question, event.target.value)} maxLength={40} />
            </label> : <label className="quiz-text-answer">Your answer
              <textarea name={question.id} rows={4} maxLength={2000} value={answer ?? ''} disabled={isLocked}
                onChange={event => type(question, event.target.value)} />
              <small className="hint">A trainer marks written answers.</small>
            </label>}
            {instant && enhanced && !isLocked && <button type="button" className="button secondary quiz-check" disabled={!isAnswered(question, answer) || saving}
              onClick={() => check(question)}><Icon name="check" />{note ? 'Check again' : 'Check answer'}</button>}
            {note && <Feedback note={note} question={question} retry={attempt.instant_retry} />}
            {forward && enhanced && index === visibleIndex && !lastForward && <div className="quiz-nav">
              <button type="button" className="button" disabled={saving || (instant && !note && isAnswered(question, answer))}
                onClick={() => advance(question)}>Next question<Icon name="chevronRight" /></button>
            </div>}
          </fieldset>
        })}
        {confirming && <div className="quiz-confirm" role="alertdialog" aria-labelledby="confirm-title">
          <p id="confirm-title"><strong>{unanswered} {unanswered === 1 ? 'question has' : 'questions have'} no answer.</strong> Submit anyway?</p>
          <div className="quiz-confirm-actions">
            <button type="button" className="button secondary" onClick={() => {
              setConfirming(false)
              const first = questions.findIndex(question => !isAnswered(question, answers[question.id]))
              if (!forward && first >= 0) go(first)
            }}>Keep answering</button>
            <button type="submit" className="button" onClick={() => setConfirming(true)}>Submit anyway</button>
          </div>
        </div>}
        <div className="quiz-nav">
          {enhanced && !forward && questions.length > 1 && <>
            <button type="button" className="button secondary quiz-back" onClick={() => go(current - 1)} disabled={current === 0}>
              <Icon name="chevronLeft" />Back
            </button>
            <div className="quiz-dots" role="group" aria-label="Jump to question">
              {questions.map((question, index) => <button key={question.id} type="button" onClick={() => go(index)}
                aria-label={`Question ${index + 1}${isAnswered(question, answers[question.id]) ? ', answered' : ''}`}
                aria-current={index === current ? 'step' : undefined} data-answered={isAnswered(question, answers[question.id]) || undefined} />)}
            </div>
          </>}
          {showSubmit && !confirming ? <SubmitButton disabled={clockLocked} />
            : !forward && enhanced && !confirming && <button type="button" className="button" onClick={() => go(current + 1)}>Next<Icon name="chevronRight" /></button>}
        </div>
      </div>
    </fieldset>
  </form>
}

function Feedback({ note, question, retry }) {
  const answerText = note.correct_choices?.length
    ? question.choices.filter(choice => note.correct_choices.includes(choice.value)).map(choice => choice.label).join(', ')
    : note.number_answer !== undefined && note.number_answer !== null ? String(note.number_answer) : null
  return <div className="quiz-feedback" role="status" data-tone={note.pending ? 'pending' : note.correct ? 'good' : 'bad'}>
    <p className="quiz-feedback-title"><Icon name={note.pending ? 'clock' : note.correct ? 'circleCheck' : 'close'} />
      {note.pending ? 'Saved. A trainer will mark this answer.' : note.correct ? 'Correct' : 'Not quite'}</p>
    {!note.pending && !note.correct && answerText && <p>Correct answer: <strong>{answerText}</strong></p>}
    {note.explanation && <p>{note.explanation}</p>}
    {retry && note.first_correct === false && note.correct && <p className="hint">Your first answer is the one that counts towards the score.</p>}
  </div>
}
