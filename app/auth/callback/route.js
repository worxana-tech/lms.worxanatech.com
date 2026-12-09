import { NextResponse } from 'next/server'
import { sessionClient } from '../../../lib/supabase'
import { isHostedDeployment, trustedOrigin } from '../../../lib/transport'

export async function GET(request) {
  const url = new URL(request.url)
  const origin = trustedOrigin(process.env.APP_URL) ?? (!isHostedDeployment() && trustedOrigin(url.origin))
  if (!origin) return new Response('Account links are unavailable.', { status: 503 })
  const code = url.searchParams.get('code')
  const recovery = url.searchParams.get('flow') === 'recovery'
  const client = code && await sessionClient({ writable: true })
  if (client) {
    const { error } = await client.auth.exchangeCodeForSession(code)
    if (!error) return NextResponse.redirect(new URL(recovery ? '/account?mode=reset' : '/dashboard', origin))
  }
  const path = recovery ? '/account?mode=forgot&status=link-error' : '/account?status=link-error'
  return NextResponse.redirect(new URL(path, origin))
}
