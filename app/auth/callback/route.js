import { NextResponse } from 'next/server'
import { readAccountProfile } from '../../../lib/course-access'
import { sessionClient } from '../../../lib/supabase'
import { googleSignInEnabled, isHostedDeployment, trustedOrigin } from '../../../lib/transport'

export async function GET(request) {
  const url = new URL(request.url)
  const origin = trustedOrigin(process.env.APP_URL) ?? (!isHostedDeployment() && trustedOrigin(url.origin))
  if (!origin) return new Response('Account links are unavailable.', { status: 503 })
  const code = url.searchParams.get('code')
  const flow = url.searchParams.get('flow')
  const recovery = flow === 'recovery'
  const google = flow === 'google'
  if (google && !googleSignInEnabled()) return NextResponse.redirect(new URL('/account?status=unavailable', origin))
  const client = code && await sessionClient({ writable: true })
  if (client) {
    const { data, error } = await client.auth.exchangeCodeForSession(code)
    if (!error && data.user) {
      if (google) {
        const { data: profile, error: profileError } = await readAccountProfile(client, data.user.id)
        if (profileError || !profile || profile.deactivated_at) {
          await client.auth.signOut({ scope: 'local' })
          return NextResponse.redirect(new URL(profile?.deactivated_at ? '/account?status=inactive' : '/account?status=google-error', origin))
        }
        if (profile.terms_required) return NextResponse.redirect(new URL('/account?mode=terms', origin))
      }
      return NextResponse.redirect(new URL(recovery ? '/account?mode=reset' : '/dashboard', origin))
    }
  }
  const path = recovery ? '/account?mode=forgot&status=link-error'
    : google ? '/account?status=google-error' : '/account?status=link-error'
  return NextResponse.redirect(new URL(path, origin))
}
