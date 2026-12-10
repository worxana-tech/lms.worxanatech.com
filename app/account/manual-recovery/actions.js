'use server'

import { redirect } from 'next/navigation'
import { sessionClient } from '../../../lib/supabase'
import { readAccountProfile } from '../../../lib/course-access'

export async function redeemRecoveryToken(token) {
  if (typeof token !== 'string' || !/^(?:[0-9a-f]{56}|[0-9a-f]{64})$/i.test(token)) {
    redirect('/account?mode=forgot&status=link-error')
  }
  const client = await sessionClient({ writable: true })
  if (!client) redirect('/account?status=unavailable')
  const { data, error } = await client.auth.verifyOtp({ token_hash: token, type: 'recovery' })
  if (error || !data.user) redirect('/account?mode=forgot&status=link-error')
  const { data: profile, error: profileError } = await readAccountProfile(client, data.user.id)
  if (profileError || !profile || profile.deactivated_at) {
    await client.auth.signOut({ scope: 'local' })
    redirect('/account?status=inactive')
  }
  redirect('/account?mode=reset')
}
