'use server'

import { isRecordId } from '../../../lib/course-access'
import { sessionClient } from '../../../lib/supabase'

export async function verifyHolder(certificate, _previous, form) {
  const input = form.get('name')
  const holder_name = typeof input === 'string' ? input.trim() : ''
  if (!isRecordId(certificate) || !holder_name || holder_name.length > 120) return { status: 'invalid' }
  const client = await sessionClient()
  if (!client) return { status: 'unavailable' }
  const { data, error } = await client.rpc('match_course_certificate', { certificate, holder_name }).maybeSingle()
  if (error) return { status: 'unavailable' }
  return data ? { status: 'verified', record: data } : { status: 'invalid' }
}
