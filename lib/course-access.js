import 'server-only'
import { notFound, redirect } from 'next/navigation'
import { sessionClient } from './supabase'

export async function requireLearnerSession(writable = false) {
  const client = await sessionClient({ writable })
  if (!client) redirect('/account?status=unavailable')
  const { data: { user } } = await client.auth.getUser()
  if (!user) redirect('/account')
  return { client, user }
}

export async function requireCourseStaff(writable = false) {
  const { client, user } = await requireLearnerSession(writable)
  const { data: profile } = await client.from('profiles').select('role').eq('id', user.id).single()
  if (!['admin', 'super_admin'].includes(profile?.role)) notFound()
  return { client, role: profile.role }
}

export function handoutPath(course, lesson) {
  return `${course}/${lesson}/handout.pdf`
}

export function isRecordId(value) {
  return typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)
}
