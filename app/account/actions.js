'use server'

import { redirect } from 'next/navigation'
import { sessionClient } from '../../lib/supabase'
import { trustedOrigin } from '../../lib/transport'

function notice(mode, status) {
  redirect(`/account?mode=${mode}&status=${status}`)
}

function callbackUrl(flow) {
  const origin = trustedOrigin(process.env.APP_URL)
  return origin ? new URL(`/auth/callback?flow=${flow}`, origin).href : null
}

export async function submitAccount(mode, form) {
  if (!['login', 'signup', 'forgot', 'reset'].includes(mode)) redirect('/account')
  const email = String(form.get('email') ?? '').trim()
  const password = String(form.get('password') ?? '')
  if (mode !== 'reset' && (!email || email.length > 254 || !email.includes('@'))) notice(mode, 'invalid')
  if (mode !== 'forgot' && (!password || Buffer.byteLength(password, 'utf8') > 72)) notice(mode, 'invalid')
  if (['signup', 'reset'].includes(mode) && password.length < 8) notice(mode, 'invalid')

  const client = await sessionClient({ writable: true })
  if (!client) notice(mode, 'unavailable')

  if (mode === 'login') {
    const { error } = await client.auth.signInWithPassword({ email, password })
    if (error) notice(mode, 'login-error')
    redirect('/dashboard')
  }
  if (mode === 'signup') {
    const fullName = String(form.get('fullName') ?? '').trim()
    if (!fullName || fullName.length > 120) notice(mode, 'invalid')
    const emailRedirectTo = callbackUrl('verify')
    if (!emailRedirectTo) notice(mode, 'unavailable')
    const { data, error } = await client.auth.signUp({ email, password,
      options: { emailRedirectTo, data: { full_name: fullName } } })
    if (error) notice(mode, 'request-error')
    if (data.session) redirect('/dashboard')
    notice(mode, 'sent')
  }
  if (mode === 'forgot') {
    const redirectTo = callbackUrl('recovery')
    if (!redirectTo) notice(mode, 'unavailable')
    const { error } = await client.auth.resetPasswordForEmail(email, { redirectTo })
    if (error) notice(mode, 'request-error')
    notice(mode, 'recovery-sent')
  }

  const { data: { user } } = await client.auth.getUser()
  if (!user) notice('forgot', 'link-error')
  const { error } = await client.auth.updateUser({ password })
  if (error) notice(mode, 'request-error')
  redirect('/dashboard')
}

export async function signOut() {
  const client = await sessionClient({ writable: true })
  if (client) await client.auth.signOut({ scope: 'local' })
  redirect('/account')
}

export async function updateProfile(form) {
  const client = await sessionClient({ writable: true })
  if (!client) redirect('/account?status=unavailable')
  const { data: { user } } = await client.auth.getUser()
  if (!user) redirect('/account')

  const name = form.get('fullName')
  const fullName = typeof name === 'string' ? name.trim() : ''
  if (!fullName || fullName.length > 120) redirect('/dashboard/profile?status=invalid')

  const { error } = await client.auth.updateUser({ data: { full_name: fullName } })
  redirect(`/dashboard/profile?status=${error ? 'error' : 'saved'}`)
}
