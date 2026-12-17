import Link from 'next/link'
import { Icon } from '../../icons'
import { startPractice } from './actions'

export function PracticeAction({ set }) {
  if (set.state === 'in_progress') return <Link className="button" href={`/dashboard/practice/${set.id}`}><Icon name="play" />Continue</Link>
  if (set.state !== 'ready') return <p className="hint practice-closed">{set.state === 'no_attempts' ? 'You have used all your rounds.' : 'Not open right now.'}</p>
  return <form action={startPractice.bind(null, set.id)}>
    <button className="button"><Icon name="play" />{set.rounds ? 'Practise again' : 'Start'}</button>
  </form>
}

export function duration(seconds) {
  if (!Number.isFinite(seconds)) return '—'
  const minutes = Math.floor(seconds / 60)
  const rest = seconds % 60
  return minutes ? `${minutes} min ${rest} s` : `${rest} s`
}

export const FEEDBACK = { instant: 'After each question', submit: 'At the end of the round' }
