import { getAccountSession, isRecordId } from '../../../lib/course-access'

function reply(data, status = 200) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } })
}

function destination(kind, id) {
  if (!isRecordId(id)) return null
  if (kind === 'payment') return '/dashboard/orders/' + id
  if (kind === 'assessment') return '/courses/' + id + '/quiz'
  if (kind === 'enrolment') return '/courses/' + id
  if (kind === 'certificate') return '/dashboard/certificates/' + id
  if (kind === 'certificate_request') return '/courses/' + id + '#certificate-title'
  if (kind === 'batch') return '/courses/' + id + '#batch-title'
  return null
}

export async function GET() {
  const { client, user, role, termsRequired, status } = await getAccountSession()
  if (status === 'unavailable') return reply({ error: 'Notifications are unavailable.' }, 503)
  if (!user) return reply({ error: 'Sign in to see notifications.' }, 401)
  if (role !== 'learner' || termsRequired) return reply({ error: 'Notifications are unavailable.' }, 403)

  const { data, error } = await client.from('learner_notifications').select('id,kind,entity_id,message,created_at')
    .eq('learner_id', user.id).order('created_at', { ascending: false }).order('id').limit(15)
    .abortSignal(AbortSignal.timeout(8000))
  if (error || !data) return reply({ error: 'Notifications could not be loaded.' }, 503)
  return reply({ items: data.map(({ id, kind, entity_id, message, created_at }) => ({
    id, message, created_at, href: destination(kind, entity_id),
  })) })
}
