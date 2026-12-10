'use client'

import { useEffect, useRef, useState } from 'react'
import { quizDeadline, quizSecondsLeft, submitExpiredQuiz } from '../../../../lib/quiz-clock'

export function QuizTimer({ expiresAt, children }) {
  const display = useRef(null)
  const submitted = useRef(false)
  const [seconds, setSeconds] = useState(null)
  const [clockUnavailable, setClockUnavailable] = useState(false)
  useEffect(() => {
    const form = display.current?.closest('form')
    if (!form || !Number.isFinite(Date.parse(expiresAt))) return
    const lifecycle = new AbortController()
    let deadline = null
    let syncing = false
    let retryAt = 0
    const markSubmitted = () => { submitted.current = true }
    form.addEventListener('submit', markSubmitted)
    const update = () => {
      if (submitted.current || deadline === null) return
      const left = quizSecondsLeft(deadline, performance.now())
      setSeconds(left)
      if (left === 0) submitExpiredQuiz(form, submitted)
    }
    async function sync() {
      if (syncing || submitted.current) return
      syncing = true
      const sentAt = performance.now()
      try {
        const response = await fetch('/api/quiz-clock', { cache: 'no-store',
          signal: AbortSignal.any([lifecycle.signal, AbortSignal.timeout(5000)]) })
        const receivedAt = performance.now()
        if (!response.ok) throw new Error('Quiz clock unavailable')
        const { now } = await response.json()
        if (lifecycle.signal.aborted) return
        const sample = quizDeadline(expiresAt, now, sentAt, receivedAt)
        deadline = Math.min(deadline ?? sample, sample)
        setClockUnavailable(false)
        update()
      } catch {
        if (!lifecycle.signal.aborted && deadline === null) setClockUnavailable(true)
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
      form.removeEventListener('submit', markSubmitted)
      document.removeEventListener('visibilitychange', resume)
      window.removeEventListener('pageshow', resume)
    }
  }, [expiresAt])
  return <>
    <p ref={display} role="timer" aria-live="off">{seconds === null ? 'Checking time remaining…' : seconds === 0 ? 'Time is up' :
      `Time remaining ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`}</p>
    {clockUnavailable && <p role="status">The timer is reconnecting. Answers unlock when the clock is available.</p>}
    {seconds === 0 && <p role="status">Submitting your selected answers…</p>}
    <fieldset className="timed-quiz-answers" aria-label="Quiz answers" disabled={seconds === null || seconds === 0}>
      {children}
    </fieldset>
  </>
}
