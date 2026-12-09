'use server'

import { notFound, redirect } from 'next/navigation'
import { requireCourseStaff } from '../../../lib/course-access'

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
