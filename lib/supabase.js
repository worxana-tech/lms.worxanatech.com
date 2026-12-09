import 'server-only'
import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import { authCookieOptions, supabaseConnection } from './transport'

export async function sessionClient({ writable = false } = {}) {
  const connection = supabaseConnection()
  if (!connection) return null

  const jar = await cookies()
  return createServerClient(connection.url, connection.key, {
    cookieOptions: authCookieOptions(),
    cookies: {
      getAll: () => jar.getAll(),
      setAll(values) {
        if (!writable) return
        values.forEach(({ name, value, options }) => jar.set(name, value, options))
      },
    },
  })
}
