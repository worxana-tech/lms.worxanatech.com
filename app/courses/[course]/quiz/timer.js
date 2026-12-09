'use client'

import { useEffect, useState } from 'react'

export function QuizTimer({ deadline }) {
  const [seconds, setSeconds] = useState(null)
  useEffect(() => {
    const expiry = Date.parse(deadline)
    const update = () => setSeconds(Math.max(0, Math.ceil((expiry - Date.now()) / 1000)))
    update()
    const interval = setInterval(update, 1000)
    return () => clearInterval(interval)
  }, [deadline])
  return <p role="timer" aria-live="off">{seconds === null ? 'Timing started' : seconds === 0 ? 'Time is up' :
    `Time remaining ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`}</p>
}
