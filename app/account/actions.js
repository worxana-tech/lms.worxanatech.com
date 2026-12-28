'use server'

import { accountErrors } from './validation'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { cookies } from 'next/headers'
import { randomUUID } from 'node:crypto'
import { sessionClient } from '../../lib/supabase'
import { authCookieOptions, googleSignInEnabled, resetEmailEnabled, trustedOrigin } from '../../lib/transport'
import { accountCaptcha } from '../../lib/account-captcha'
import { readAccountProfile, requireLearnerSession } from '../../lib/course-access'
import { accountPath, accountReturnCookie, accountReturnTo } from '../../lib/account-navigation'

function callbackUrl(flow) {
  const origin = trustedOrigin(process.env.APP_URL)
  return origin ? new URL('/auth/callback?flow=' + flow, origin).href : null
}

// Keep the registered callback URLs stable across providers.
async function rememberDestination(flow, value) {
  const jar = await cookies()
  jar.set(accountReturnCookie(flow), accountReturnTo(value), {
    ...authCookieOptions(), path: '/auth/callback', maxAge: 3600,
  })
}

async function finishSignIn(client, user, next) {
  const { data: profile, error } = await readAccountProfile(client, user.id)
  if (error || !profile || profile.deactivated_at) {
    await client.auth.signOut({ scope: 'local' })
    return profile?.deactivated_at ? 'inactive' : 'unavailable'
  }
  redirect(profile.terms_required ? accountPath({ mode: 'terms', next }) : next || '/dashboard')
}

export async function startGoogleSignIn(mode, value) {
  const next = accountReturnTo(value)
  if (!googleSignInEnabled()) redirect(accountPath({ mode, status: 'unavailable', next }))
  const client = await sessionClient({ writable: true })
  if (!client) redirect(accountPath({ mode, status: 'unavailable', next }))
  const { data, error } = await client.auth.signInWithOAuth({
    provider: 'google', options: { redirectTo: callbackUrl('google'), skipBrowserRedirect: true },
  })
  if (error || !data?.url) redirect(accountPath({ mode, status: 'google-error', next }))
  await rememberDestination('google', next)
  redirect(data.url)
}

export async function submitAccount(mode, value, _previous, form) {
  if (!['login', 'signup', 'forgot', 'reset', 'terms'].includes(mode)) redirect('/account')
  const next = accountReturnTo(value)
  // A form opened before email recovery was disabled can still submit.
  if (mode === 'forgot' && !resetEmailEnabled()) redirect(accountPath({ mode, next }))
  const email = String(form.get('email') ?? '').trim().slice(0, 255)
  const fullName = String(form.get('fullName') ?? '').trim().slice(0, 121)
  const password = String(form.get('password') ?? '')
  const captcha = accountCaptcha()
  const token = captcha.siteKey ? form.get('cf-turnstile-response') : undefined
  const captchaToken = typeof token === 'string' && token.length <= 2048 ? token : undefined
  const feedback = (status, field) => ({ status, field, email, fullName, attempt: randomUUID() })
  const errors = accountErrors(mode, form)
  if (Object.keys(errors).length) return { errors, email, fullName, attempt: randomUUID() }
  const authError = (error, fallback) => {
    if (error.status === 429) return feedback('rate-limited')
    if (error.code === 'captcha_failed') return feedback(captcha.siteKey ? 'captcha-required' : 'unavailable')
    return feedback(fallback)
  }

  if (mode === 'terms') {
    const { client, termsRequired } = await requireLearnerSession(true, { allowPendingTerms: true })
    if (termsRequired) {
      if (form.get('acceptPolicies') !== 'on') return feedback('policies', 'policies')
      const { data, error } = await client.rpc('accept_account_policies')
      if (error || !data) return feedback('request-error')
    }
    redirect(next || '/dashboard')
  }

  if (mode !== 'reset' && (!email || email.length > 254 || !email.includes('@'))) return feedback('email-invalid', 'email')
  if (mode !== 'forgot' && (!password || Buffer.byteLength(password, 'utf8') > 72)) return feedback('password-invalid', 'password')
  if (['signup', 'reset'].includes(mode) && password.length < 8) return feedback('password-short', 'password')
  if (mode !== 'reset') {
    if (!captcha.available) return feedback('unavailable')
    if (captcha.siteKey && !captchaToken) return feedback('captcha-required')
  }

  const client = await sessionClient({ writable: true })
  if (!client) return feedback('unavailable')

  if (mode === 'login') {
    const { data, error } = await client.auth.signInWithPassword({ email, password, options: { captchaToken } })
    if (error) return authError(error, 'login-error')
    return feedback(await finishSignIn(client, data.user, next))
  }
  if (mode === 'signup') {
    if (!fullName || fullName.length > 120) return feedback('name-invalid', 'name')
    if (form.get('acceptPolicies') !== 'on') return feedback('policies', 'policies')
    const emailRedirectTo = callbackUrl('verify')
    if (!emailRedirectTo) return feedback('unavailable')
    const { data, error } = await client.auth.signUp({ email, password,
      options: { emailRedirectTo, captchaToken, data: { full_name: fullName } } })
    if (error) return authError(error, 'request-error')
    if (data.session) return feedback(await finishSignIn(client, data.user, next))
    await rememberDestination('verify', next)
    return feedback('sent')
  }
  if (mode === 'forgot') {
    const redirectTo = callbackUrl('recovery')
    if (!redirectTo) return feedback('unavailable')
    const { error } = await client.auth.resetPasswordForEmail(email, { redirectTo, captchaToken })
    if (error) return authError(error, 'request-error')
    await rememberDestination('recovery', next)
    return feedback('recovery-sent')
  }

  const session = await requireLearnerSession(true)
  const verified = await session.client.auth.getUser()
  if (verified.data.user?.id !== session.user.id) return feedback('request-error')
  const { error } = await session.client.auth.updateUser({ password })
  if (error) return feedback('request-error')
  redirect(next || '/dashboard')
}

export async function signOut() {
  const client = await sessionClient({ writable: true })
  const result = client && await client.auth.signOut({ scope: 'local' })
  redirect(result?.error ? '/?account=sign-out-error' : '/?account=signed-out')
}

export async function updateProfile(_previous, form) {
  const { client } = await requireLearnerSession(true)
  const name = form.get('fullName')
  const fullName = typeof name === 'string' ? name.trim() : ''
  const phone = String(form.get('phone') ?? '').trim()
  const summary = String(form.get('summary') ?? '').trim()
  const answer = status => ({ status, values: { fullName, phone, summary } })
  if (!fullName || fullName.length > 120) return answer('name')
  if (phone && !/^[+\d ()-]{5,30}$/.test(phone)) return answer('phone')
  if (summary.length > 1000) return answer('summary')

  const { error } = await client.auth.updateUser({ data: { full_name: fullName, profile_phone: phone, professional_summary: summary } })
  if (!error) {
    // The name on the page comes from the session token, so renew it now.
    await client.auth.refreshSession()
    revalidatePath('/', 'layout')
  }
  return answer(error ? 'error' : 'saved')
}

export async function changePassword(form) {
  const { client } = await requireLearnerSession(true)
  const current_password = String(form.get('currentPassword') ?? '')
  const password = String(form.get('newPassword') ?? '')
  if (!current_password || Buffer.byteLength(current_password, 'utf8') > 72 || password.length < 8 || Buffer.byteLength(password, 'utf8') > 72) {
    redirect('/dashboard/profile?status=password-invalid')
  }
  const verified = await client.auth.getUser()
  if (!verified.data.user) redirect('/dashboard/profile?status=password-error')
  const { error } = await client.auth.updateUser({ current_password, password })
  redirect(`/dashboard/profile?status=${error ? 'password-error' : 'password-saved'}`)
}

export async function updateProfilePhoto(form) {
  const { client, user } = await requireLearnerSession(true)
  const photo = form.get('photo')
  if (!(photo instanceof File) || photo.size < 12 || photo.size > 2097152) redirect('/dashboard/profile?status=photo-invalid')
  const header = Buffer.from(await photo.slice(0, 12).arrayBuffer())
  const valid = {
    'image/jpeg': () => header.subarray(0, 3).equals(Buffer.from([255, 216, 255])),
    'image/png': () => header.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])),
    'image/webp': () => header.toString('ascii', 0, 4) === 'RIFF' && header.toString('ascii', 8, 12) === 'WEBP',
  }
  if (!Object.hasOwn(valid, photo.type) || !valid[photo.type]()) redirect('/dashboard/profile?status=photo-invalid')
  const { error } = await client.storage.from('profile-photos').upload(user.id, photo, { contentType: photo.type, upsert: true })
  redirect(`/dashboard/profile?status=${error ? 'error' : 'photo-saved'}`)
}
