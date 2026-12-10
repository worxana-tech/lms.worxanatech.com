'use server'

import { redirect } from 'next/navigation'
import { randomUUID } from 'node:crypto'
import { sessionClient } from '../../lib/supabase'
import { googleSignInEnabled, trustedOrigin } from '../../lib/transport'
import { accountCaptcha } from '../../lib/account-captcha'
import { requireLearnerSession } from '../../lib/course-access'

function notice(mode, status) {
  const refresh = accountCaptcha().siteKey && mode !== 'reset' ? `&check=${randomUUID()}` : ''
  redirect(`/account?mode=${mode}&status=${status}${refresh}`)
}

function callbackUrl(flow) {
  const origin = trustedOrigin(process.env.APP_URL)
  return origin ? new URL(`/auth/callback?flow=${flow}`, origin).href : null
}

export async function startGoogleSignIn() {
  if (!googleSignInEnabled()) notice('login', 'unavailable')
  const client = await sessionClient({ writable: true })
  if (!client) notice('login', 'unavailable')
  const { data, error } = await client.auth.signInWithOAuth({
    provider: 'google', options: { redirectTo: callbackUrl('google'), skipBrowserRedirect: true },
  })
  if (error || !data?.url) notice('login', 'google-error')
  redirect(data.url)
}

export async function acceptAccountPolicies(form) {
  const { client, termsRequired } = await requireLearnerSession(true, { allowPendingTerms: true })
  if (!termsRequired) redirect('/dashboard')
  if (form.get('acceptPolicies') !== 'on') notice('terms', 'policies')
  const { data, error } = await client.rpc('accept_account_policies')
  if (error || !data) notice('terms', 'request-error')
  redirect('/dashboard')
}

export async function submitAccount(mode, form) {
  if (!['login', 'signup', 'forgot', 'reset'].includes(mode)) redirect('/account')
  const email = String(form.get('email') ?? '').trim()
  const password = String(form.get('password') ?? '')
  const captcha = accountCaptcha()
  const token = captcha.siteKey ? form.get('cf-turnstile-response') : undefined
  const captchaToken = typeof token === 'string' && token.length <= 2048 ? token : undefined
  if (mode !== 'reset' && (!email || email.length > 254 || !email.includes('@'))) notice(mode, 'invalid')
  if (mode !== 'forgot' && (!password || Buffer.byteLength(password, 'utf8') > 72)) notice(mode, 'invalid')
  if (['signup', 'reset'].includes(mode) && password.length < 8) notice(mode, 'invalid')
  if (mode !== 'reset') {
    if (!captcha.available) notice(mode, 'unavailable')
    if (captcha.siteKey && !captchaToken) notice(mode, 'captcha-required')
  }

  const client = await sessionClient({ writable: true })
  if (!client) notice(mode, 'unavailable')

  if (mode === 'login') {
    const { error } = await client.auth.signInWithPassword({ email, password, options: { captchaToken } })
    if (error?.status === 429) notice(mode, 'rate-limited')
    if (error?.code === 'captcha_failed') notice(mode, captcha.siteKey ? 'captcha-required' : 'unavailable')
    if (error) notice(mode, 'login-error')
    redirect('/dashboard')
  }
  if (mode === 'signup') {
    const fullName = String(form.get('fullName') ?? '').trim()
    if (!fullName || fullName.length > 120) notice(mode, 'invalid')
    if (form.get('acceptPolicies') !== 'on') notice(mode, 'policies')
    const emailRedirectTo = callbackUrl('verify')
    if (!emailRedirectTo) notice(mode, 'unavailable')
    const { data, error } = await client.auth.signUp({ email, password,
      options: { emailRedirectTo, captchaToken, data: { full_name: fullName } } })
    if (error?.status === 429) notice(mode, 'rate-limited')
    if (error?.code === 'captcha_failed') notice(mode, captcha.siteKey ? 'captcha-required' : 'unavailable')
    if (error) notice(mode, 'request-error')
    if (data.session) redirect('/dashboard')
    notice(mode, 'sent')
  }
  if (mode === 'forgot') {
    const redirectTo = callbackUrl('recovery')
    if (!redirectTo) notice(mode, 'unavailable')
    const { error } = await client.auth.resetPasswordForEmail(email, { redirectTo, captchaToken })
    if (error?.status === 429) notice(mode, 'rate-limited')
    if (error?.code === 'captcha_failed') notice(mode, captcha.siteKey ? 'captcha-required' : 'unavailable')
    if (error) notice(mode, 'request-error')
    notice(mode, 'recovery-sent')
  }

  const session = await requireLearnerSession(true)
  const { error } = await session.client.auth.updateUser({ password })
  if (error) notice(mode, 'request-error')
  redirect('/dashboard')
}

export async function signOut() {
  const client = await sessionClient({ writable: true })
  if (client) await client.auth.signOut({ scope: 'local' })
  redirect('/account')
}

export async function updateProfile(form) {
  const { client } = await requireLearnerSession(true)
  const name = form.get('fullName')
  const fullName = typeof name === 'string' ? name.trim() : ''
  const phone = String(form.get('phone') ?? '').trim()
  const summary = String(form.get('summary') ?? '').trim()
  if (!fullName || fullName.length > 120 || (phone && !/^[+\d ()-]{5,30}$/.test(phone)) || summary.length > 1000) {
    redirect('/dashboard/profile?status=invalid')
  }

  const { error } = await client.auth.updateUser({ data: { full_name: fullName, profile_phone: phone, professional_summary: summary } })
  redirect(`/dashboard/profile?status=${error ? 'error' : 'saved'}`)
}

export async function changePassword(form) {
  const { client } = await requireLearnerSession(true)
  const current_password = String(form.get('currentPassword') ?? '')
  const password = String(form.get('newPassword') ?? '')
  if (!current_password || Buffer.byteLength(current_password, 'utf8') > 72 || password.length < 8 || Buffer.byteLength(password, 'utf8') > 72) {
    redirect('/dashboard/profile?status=password-invalid')
  }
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
