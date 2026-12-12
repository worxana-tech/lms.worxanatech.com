import { recentNotifications, notificationItems } from '../../../lib/notifications'
import { getAccountSession } from '../../../lib/course-access'

function reply(data, status = 200) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } })
}

export async function GET() {
  const { client, user, role, termsRequired, status } = await getAccountSession()
  if (status === 'unavailable') return reply({ error: 'Notifications are unavailable.' }, 503)
  if (!user) return reply({ error: 'Sign in to see notifications.' }, 401)
  if (role !== 'learner' || termsRequired) return reply({ error: 'Notifications are unavailable.' }, 403)

  const { data, error } = await recentNotifications(client, user.id, 15)
  if (error || !data) return reply({ error: 'Notifications could not be loaded.' }, 503)
  return reply({ items: await notificationItems(client, data) })
}
