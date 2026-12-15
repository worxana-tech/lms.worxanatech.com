import { dateTimeInIndia } from '../../../../lib/dates'

export const LEARNER_KIND = { graded: 'Assessment', practice: 'Practice quiz', survey: 'Survey' }

export function stateLabel(item) {
  switch (item.state) {
    case 'ready': return { text: !item.attempts_used ? (item.kind === 'survey' ? 'Start survey' : 'Start quiz') : item.passed ? 'Retake' : 'Try again', tone: 'accent' }
    case 'in_progress': return { text: 'Continue', tone: 'warn' }
    case 'passed': return { text: 'Passed', tone: 'good' }
    case 'finished': return { text: 'Done', tone: 'good' }
    case 'no_attempts': return { text: item.passed ? 'Passed' : 'No attempts left', tone: item.passed ? 'good' : 'muted' }
    case 'cooldown': return { text: 'Available later', tone: 'muted' }
    case 'not_open': return { text: 'Opens later', tone: 'muted' }
    case 'closed': return { text: 'Closed', tone: 'muted' }
    case 'locked': return { text: 'Locked', tone: 'muted' }
    default: return null
  }
}

export function stateMessage(item) {
  switch (item.state) {
    case 'not_open': return `This quiz opens on ${dateTimeInIndia(item.opens_at)} IST.`
    case 'closed': return `This quiz closed on ${dateTimeInIndia(item.closed_at)} IST.`
    case 'locked': return item.reason
    case 'cooldown': return `Your next attempt opens on ${dateTimeInIndia(item.available_at)} IST.`
    case 'no_attempts': return 'You have used all your attempts. Ask your trainer if you need another one.'
    case 'passed': return 'You have passed this quiz.'
    case 'finished': return 'You have finished this quiz.'
    default: return null
  }
}

export function waitText(minutes) {
  if (!minutes) return 'No wait'
  if (minutes % 1440 === 0) return `${minutes / 1440} ${minutes === 1440 ? 'day' : 'days'}`
  if (minutes % 60 === 0) return `${minutes / 60} ${minutes === 60 ? 'hour' : 'hours'}`
  return `${minutes} min`
}

export const RESULT_TIMING = {
  instant: 'After each question', submit: 'When you submit', release: 'When your trainer releases them', close: 'After the quiz closes',
}
