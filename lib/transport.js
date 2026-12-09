const loopback = new Set(['localhost', '127.0.0.1', '[::1]'])

export function trustedOrigin(value, platform = process.env.VERCEL_ENV) {
  try {
    const url = new URL(value)
    if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) return null
    if (url.protocol === 'https:' || (
      url.protocol === 'http:' && !platform && loopback.has(url.hostname)
    )) return url.origin
  } catch {}
  return null
}

export function supabaseConnection() {
  const url = trustedOrigin(process.env.SUPABASE_URL)
  const key = process.env.SUPABASE_PUBLISHABLE_KEY
  return url && key ? { url, key } : null
}

export function authCookieOptions() {
  const appOrigin = trustedOrigin(process.env.APP_URL)
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: Boolean(process.env.VERCEL_ENV || appOrigin?.startsWith('https:')),
  }
}
