import 'server-only'
import { cache } from 'react'
import { headers } from 'next/headers'
import { notFound, redirect } from 'next/navigation'
import { sessionClient } from './supabase'
import { accountPath } from './account-navigation'

async function readSession(writable = false) {
  const client = await sessionClient({ writable })
  if (!client) return { status: 'unavailable' }
  const { data } = await client.auth.getClaims()
  const claims = data?.claims
  if (!claims?.sub) return { client }
  // Authorisation still comes from the live profile, never editable JWT metadata.
  const user = { id: claims.sub, email: claims.email, user_metadata: claims.user_metadata }
  const { data: profile, error } = await readAccountProfile(client, user.id)
  if (error || !profile) return { status: 'unavailable' }
  if (profile.deactivated_at) return { status: 'inactive' }
  return { client, user, role: profile.role, termsRequired: profile.terms_required }
}

export const getAccountSession = cache(readSession)

export async function requireLearnerSession(writable = false, { allowPendingTerms = false } = {}) {
  const session = await (writable ? readSession(true) : getAccountSession())
  if (!session.user || (session.termsRequired && !allowPendingTerms)) {
    const next = (await headers()).get('x-worxana-return-path')
    redirect(accountPath({ next, status: session.status, mode: session.termsRequired ? 'terms' : undefined }))
  }
  return session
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
  return course + '/' + lesson + '/' + (version ?? 'handout') + '.pdf'
}

export function isRecordId(value) {
  return typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)
}
