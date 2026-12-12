const loopback = new Set(['localhost', '127.0.0.1', '[::1]'])

export function isHostedDeployment() {
  return Boolean(process.env.VERCEL_ENV || process.env.NETLIFY === 'true' || process.env.WORXANA_HOSTED === '1')
}

export function isProductionDeployment() {
  return process.env.VERCEL_ENV ? process.env.VERCEL_ENV === 'production' : isHostedDeployment()
}

export function trustedOrigin(value, hosted = isHostedDeployment()) {
  try {
    const url = new URL(value)
    if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) return null
    if (url.protocol === 'https:' || (
      url.protocol === 'http:' && !hosted && loopback.has(url.hostname)
    )) return url.origin
  } catch {}
  return null
}

export function supabaseConnection() {
  const url = trustedOrigin(process.env.SUPABASE_URL)
  const key = process.env.SUPABASE_PUBLISHABLE_KEY
  return url && key ? { url, key } : null
}

export function googleSignInEnabled() {
  return process.env.AUTH_GOOGLE === 'on' && Boolean(supabaseConnection() && trustedOrigin(process.env.APP_URL))
}

export function resetEmailEnabled() {
  return process.env.AUTH_RESET_EMAIL === 'on'
}

export function authCookieOptions() {
  const appOrigin = trustedOrigin(process.env.APP_URL)
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: isHostedDeployment() || Boolean(appOrigin?.startsWith('https:')),
  }
}
