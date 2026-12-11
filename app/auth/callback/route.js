import { NextResponse } from 'next/server'
import { readAccountProfile } from '../../../lib/course-access'
import { sessionClient } from '../../../lib/supabase'
import { accountPath, accountReturnCookie, accountReturnTo } from '../../../lib/account-navigation'
import { authCookieOptions, googleSignInEnabled, isHostedDeployment, trustedOrigin } from '../../../lib/transport'

export async function GET(request) {
  const url = new URL(request.url)
  const origin = trustedOrigin(process.env.APP_URL) ?? (!isHostedDeployment() && trustedOrigin(url.origin))
  if (!origin) return new Response('Account links are unavailable.', { status: 503 })
  const code = url.searchParams.get('code')
  const flow = url.searchParams.get('flow')
  const recovery = flow === 'recovery'
  const google = flow === 'google'
  const cookie = ['google', 'recovery', 'verify'].includes(flow) ? accountReturnCookie(flow) : null
  const next = cookie ? accountReturnTo(request.cookies.get(cookie)?.value) : ''
  function finish(path) {
    const response = NextResponse.redirect(new URL(path, origin))
    if (cookie) response.cookies.set(cookie, '', { ...authCookieOptions(), path: '/auth/callback', maxAge: 0 })
    return response
  }
  if (google && !googleSignInEnabled()) return finish(accountPath({ status: 'unavailable', next }))
  const client = code && await sessionClient({ writable: true })
  if (client) {
    const { data, error } = await client.auth.exchangeCodeForSession(code)
    if (!error && data.user) {
      if (recovery) return finish(accountPath({ mode: 'reset', next }))
      const { data: profile, error: profileError } = await readAccountProfile(client, data.user.id)
      if (profileError || !profile || profile.deactivated_at) {
        await client.auth.signOut({ scope: 'local' })
        return finish(accountPath({ status: profile?.deactivated_at ? 'inactive' : google ? 'google-error' : 'unavailable', next }))
      }
      if (profile.terms_required) return finish(accountPath({ mode: 'terms', next }))
      return finish(next || '/dashboard')
    }
  }
  return finish(accountPath({ mode: recovery ? 'forgot' : 'login', status: google ? 'google-error' : 'link-error', next }))
}
