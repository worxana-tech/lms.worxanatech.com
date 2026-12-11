import { createServerClient } from '@supabase/ssr'
import { NextResponse } from 'next/server'
import { authCookieOptions, supabaseConnection } from './lib/transport'
import { accountReturnTo } from './lib/account-navigation'

export async function proxy(request) {
  const headers = new Headers(request.headers)
  headers.delete('x-worxana-return-path')
  const current = request.nextUrl.clone()
  current.searchParams.delete('_rsc')
  const destination = accountReturnTo(current.pathname + current.search)
  if (destination) headers.set('x-worxana-return-path', destination)

  const next = () => {
    const cookie = request.headers.get('cookie')
    if (cookie) headers.set('cookie', cookie)
    else headers.delete('cookie')
    const response = NextResponse.next({ request: { headers } })
    response.headers.set('Cache-Control', 'private, no-store')
    return response
  }
  let response = next()
  const connection = supabaseConnection()
  if (!connection) return response

  const client = createServerClient(connection.url, connection.key, {
    cookieOptions: authCookieOptions(),
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll(values, responseHeaders) {
        values.forEach(({ name, value }) => request.cookies.set(name, value))
        response = next()
        values.forEach(({ name, value, options }) => response.cookies.set(name, value, options))
        Object.entries(responseHeaders ?? {}).forEach(([name, value]) => response.headers.set(name, value))
      },
    },
  })
  await client.auth.getClaims()
  response.headers.set('Cache-Control', 'private, no-store')
  return response
}

export const config = {
  matcher: ['/', '/dashboard/:path*', '/account', '/courses/:path*', '/practice/:path*', '/catalogue',
    '/learning-paths', '/api/notifications', '/certificates/:path*', '/terms', '/privacy', '/contact'],
}
