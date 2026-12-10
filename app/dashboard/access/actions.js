'use server'

import { notFound, redirect } from 'next/navigation'
import { requireCourseStaff } from '../../../lib/course-access'
import { createClient } from '@supabase/supabase-js'
import { supabaseConnection, trustedOrigin } from '../../../lib/transport'

export async function updateAccountRole(form) {
  const { client, role } = await requireCourseStaff(true)
  if (role !== 'super_admin') notFound()
  const email = String(form.get('email') ?? '').trim()
  const newRole = String(form.get('role') ?? '')
  if (!email || email.length > 254 || !['learner', 'admin', 'super_admin'].includes(newRole)) {
    redirect('/dashboard/access?status=invalid')
  }
  const { error } = await client.rpc('set_account_role', { account_email: email, new_role: newRole })
  if (error?.code === 'P0002') redirect('/dashboard/access?status=missing')
  redirect(`/dashboard/access?status=${error ? 'error' : 'saved'}`)
}

export async function updateAccountStatus(form) {
  const { client, role } = await requireCourseStaff(true)
  if (role !== 'super_admin') notFound()
  const email = String(form.get('email') ?? '').trim()
  const state = form.get('state')
  const reason = String(form.get('reason') ?? '').trim()
  if (!email || email.length > 254 || !['active', 'inactive'].includes(state) || !reason || reason.length > 500) {
    redirect('/dashboard/access?status=invalid')
  }
  const { error } = await client.rpc('set_account_active_by_email', { account_email: email, active: state === 'active', reason })
  if (error?.code === 'P0002') redirect('/dashboard/access?status=account-missing')
  redirect(`/dashboard/access?status=${error ? 'status-error' : 'status-saved'}`)
}

export async function createRecoveryLink(previous, form) {
  const { client, role } = await requireCourseStaff(true)
  if (role !== 'super_admin') notFound()
  const email = String(form.get('email') ?? '').trim()
  const reason = String(form.get('reason') ?? '').trim()
  if (!email.includes('@') || email.length > 254 || !reason || reason.length > 500 || form.get('verified') !== 'on') {
    return { error: 'Enter the learner email, verification note and confirmation.' }
  }
  const connection = supabaseConnection()
  const origin = trustedOrigin(process.env.APP_URL)
  const adminKey = process.env.SUPABASE_RECOVERY_SECRET
  if (!connection || !origin || !adminKey) return { error: 'Manual recovery is unavailable.' }
  const { data: learnerEmail, error: auditError } = await client.rpc('record_manual_recovery', { account_email: email, reason })
  if (auditError || !learnerEmail) return { error: 'Could not find an active learner or record the request.' }
  const admin = createClient(connection.url, adminKey, { auth: { persistSession: false, autoRefreshToken: false } })
  const { data, error } = await admin.auth.admin.generateLink({ type: 'recovery', email: learnerEmail })
  const token = data?.properties?.hashed_token
  if (error || !token) return { error: 'Could not generate the reset link. Try again.' }
  return { link: `${origin}/account/manual-recovery#${encodeURIComponent(token)}` }
}
