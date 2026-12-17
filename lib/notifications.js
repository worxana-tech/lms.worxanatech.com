import { isRecordId } from './course-access'

function destination(kind, id, lessons) {
  if (!isRecordId(id)) return null
  if (kind === 'payment') return '/dashboard/orders/' + id
  if (kind === 'assessment') return '/courses/' + id + '/quiz'
  if (kind === 'practice') return '/dashboard/practice/' + id
  if (kind === 'class' || kind === 'lesson') {
    const course = lessons.get(id)
    return isRecordId(course) ? '/courses/' + course + '/lessons/' + id : null
  }
  if (kind === 'access' || kind === 'enrolment') return '/courses/' + id
  if (kind === 'certificate') return '/dashboard/certificates/' + id
  if (kind === 'certificate_request') return '/courses/' + id + '#certificate-title'
  if (kind === 'batch') return '/courses/' + id + '#batch-title'
  return null
}

// Only resolve visible lessons, in one request for all items on this page.
export async function notificationItems(client, rows) {
  const ids = [...new Set(rows.filter(row => ['lesson', 'class'].includes(row.kind) && isRecordId(row.entity_id))
    .map(row => row.entity_id))]
  const lessons = ids.length ? (await client.from('lessons').select('id,course_id').in('id', ids)).data : []
  const lookup = new Map((lessons ?? []).map(lesson => [lesson.id, lesson.course_id]))
  return rows.map(({ id, kind, entity_id, message, created_at }) => ({
    id, message, created_at, href: destination(kind, entity_id, lookup),
  }))
}

export async function recentNotifications(client, learner, limit) {
  const { error } = await client.rpc('refresh_my_notifications').abortSignal(AbortSignal.timeout(8000))
  if (error) return { error }
  return client.from('learner_notifications').select('id,kind,entity_id,message,created_at')
    .eq('learner_id', learner).order('created_at', { ascending: false }).order('id').limit(limit)
    .abortSignal(AbortSignal.timeout(8000))
}
