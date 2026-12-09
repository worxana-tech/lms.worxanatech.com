'use client'

import { useEffect, useRef, useState } from 'react'

export function QuizTimer({ remainingMs }) {
  const display = useRef(null)
  const [seconds, setSeconds] = useState(null)
  useEffect(() => {
    const form = display.current?.closest('form')
    if (!form || !Number.isFinite(remainingMs)) return
    const end = performance.now() + remainingMs
    let submitted = false
    let interval
    const markSubmitted = () => { submitted = true }
    form.addEventListener('submit', markSubmitted)
    const update = () => {
      const left = Math.max(0, Math.ceil((end - performance.now()) / 1000))
      setSeconds(left)
      if (left > 0) return
      clearInterval(interval)
      if (!submitted) form.requestSubmit()
      // Form submission must capture the selected values before its controls are disabled.
      for (const field of form.querySelectorAll('fieldset')) field.disabled = true
      for (const button of form.querySelectorAll('button[type="submit"]')) button.disabled = true
    }
    interval = setInterval(update, 200)
    update()
    document.addEventListener('visibilitychange', update)
    return () => {
      clearInterval(interval)
      form.removeEventListener('submit', markSubmitted)
      document.removeEventListener('visibilitychange', update)
    }
  }, [remainingMs])
  return <>
    <p ref={display} role="timer" aria-live="off">{seconds === null ? 'Timing started' : seconds === 0 ? 'Time is up' :
      `Time remaining ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`}</p>
    {seconds === 0 && <p role="status">Submitting your selected answers…</p>}
  </>
}
