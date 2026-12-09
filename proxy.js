import { createServerClient } from '@supabase/ssr'
import { NextResponse } from 'next/server'
import { authCookieOptions, supabaseConnection } from './lib/transport'

export async function proxy(request) {
  const connection = supabaseConnection()
  if (!connection) return NextResponse.next()

  let response = NextResponse.next({ request })
  const client = createServerClient(connection.url, connection.key, {
    cookieOptions: authCookieOptions(),
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll(values, headers) {
        values.forEach(({ name, value }) => request.cookies.set(name, value))
        response = NextResponse.next({ request })
        values.forEach(({ name, value, options }) => response.cookies.set(name, value, options))
        Object.entries(headers ?? {}).forEach(([name, value]) => response.headers.set(name, value))
      },
    },
  })
  await client.auth.getClaims()
  response.headers.set('Cache-Control', 'private, no-store')
  return response
}

export const config = { matcher: ['/dashboard/:path*', '/account', '/courses/:path*'] }
