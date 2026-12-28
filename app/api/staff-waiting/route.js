import { getAccountSession } from '../../../lib/course-access'
import { staffWaiting } from '../../../lib/staff-waiting'

function reply(data, status = 200) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } })
}

export async function GET() {
  const { client, user, role, termsRequired, status } = await getAccountSession()
  if (status === 'unavailable') return reply({ error: 'Waiting work is unavailable.' }, 503)
  if (!user) return reply({ error: 'Sign in to see waiting work.' }, 401)
  if (!['admin', 'super_admin'].includes(role) || termsRequired) return reply({ error: 'Waiting work is unavailable.' }, 403)

  const waiting = await staffWaiting(client, role)
  if (waiting.unavailable) return reply({ error: 'Waiting work could not be loaded.' }, 503)
  return reply(waiting)
}
