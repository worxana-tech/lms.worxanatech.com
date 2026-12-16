'use client'

import { useOptimistic, useTransition } from 'react'
import { useFormStatus } from 'react-dom'
import { m } from 'motion/react'
import { Icon } from '../../../../icons'

function NextButton({ children }) {
  const { pending } = useFormStatus()
  return <button className="button" disabled={pending} aria-busy={pending || undefined}>
    {pending ? 'Opening…' : children}<Icon name="arrow" />
  </button>
}

// Sticky lesson bar: marks the lesson complete at once (the server redirect confirms it) and offers the next lesson.
export function LessonBar({ readOnly, completeAction, completed, blocked, nextAction, nextTitle, progressLabel }) {
  const [done, setDone] = useOptimistic(Boolean(completed))
  const [pending, startTransition] = useTransition()
  const complete = () => startTransition(async () => { setDone(true); await completeAction() })
  return <div className="lesson-bar" role="region" aria-label="Lesson progress">
    {!readOnly && <div className="lesson-bar-status">
      {done ? <p className="lesson-done" role="status">
        <m.span className="lesson-done-badge" initial={completed ? false : { scale: 0, rotate: -30 }} animate={{ scale: 1, rotate: 0 }}
          transition={{ type: 'spring', stiffness: 380, damping: 14 }} aria-hidden="true"><Icon name="check" /></m.span>
        Lesson completed
      </p> : blocked ? <p className="hint" role="status">{blocked}</p>
        : <button type="button" className="button complete-button" onClick={complete} disabled={pending}>
          <Icon name="circleCheck" />Mark complete
        </button>}
      {progressLabel && <span className="lesson-bar-progress">{progressLabel}</span>}
    </div>}
    {nextAction && <form action={nextAction} className="lesson-bar-next">
      <span className="lesson-bar-next-label">Next<span>{nextTitle}</span></span>
      <NextButton>Next lesson</NextButton>
    </form>}
  </div>
}
