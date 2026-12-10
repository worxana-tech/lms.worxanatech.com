import 'server-only'
import { notFound, redirect } from 'next/navigation'
import { sessionClient } from './supabase'

export async function requireLearnerSession(writable = false, { allowPendingTerms = false } = {}) {
  const client = await sessionClient({ writable })
  if (!client) redirect('/account?status=unavailable')
  const { data: { user } } = await client.auth.getUser()
  if (!user) redirect('/account')
  const { data: profile, error } = await readAccountProfile(client, user.id)
  if (error || !profile) redirect('/account?status=unavailable')
  if (profile.deactivated_at) redirect('/account?status=inactive')
  if (profile.terms_required && !allowPendingTerms) redirect('/account?mode=terms')
  return { client, user, role: profile.role, termsRequired: profile.terms_required }
}

export function readAccountProfile(client, userId) {
  return client.from('profiles').select('role,deactivated_at,terms_required').eq('id', userId).single()
}

export async function requireCourseStaff(writable = false) {
  const session = await requireLearnerSession(writable)
  if (!['admin', 'super_admin'].includes(session.role)) notFound()
  return session
}

export async function requireSuperAdmin(writable = false) {
  const session = await requireCourseStaff(writable)
  if (session.role !== 'super_admin') notFound()
  return session
}

export function handoutPath(course, lesson, version = null) {
  return `${course}/${lesson}/${version ?? 'handout'}.pdf`
}

export function isRecordId(value) {
  return typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)
}
