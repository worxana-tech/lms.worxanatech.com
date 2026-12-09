import 'server-only'
import { createHmac } from 'node:crypto'
import { isIP } from 'node:net'
import { headers } from 'next/headers'
import { createClient } from '@supabase/supabase-js'
import { supabaseConnection, trustedOrigin } from './transport'

const localAccounts = new Map()

export async function reservePasswordAttempt(email) {
  const key = process.env.SUPABASE_AUTH_THROTTLE_KEY
  const normalized = email.trim().toLowerCase()
  const connection = supabaseConnection()
  if (!connection) return null

  if (!key) {
    const origin = trustedOrigin(process.env.APP_URL)
    if (process.env.VERCEL_ENV || !origin || !['localhost', '127.0.0.1', '[::1]'].includes(new URL(origin).hostname)) return null
    const now = Date.now()
    for (const [account, attempt] of localAccounts) if (attempt.until <= now) localAccounts.delete(account)
    const attempt = localAccounts.get(normalized) ?? { count: 0, until: now + 15 * 60 * 1000 }
    if (attempt.count >= 5 || (!localAccounts.has(normalized) && localAccounts.size >= 1000)) return { blocked: true }
    attempt.count += 1
    localAccounts.set(normalized, attempt)
    return { clear: () => localAccounts.delete(normalized) }
  }

  const upstream = createClient(connection.url, key, { auth: { persistSession: false, autoRefreshToken: false } })
  const forwarded = process.env.VERCEL === '1' ? (await headers()).get('x-vercel-forwarded-for')?.trim() : ''
  const source = isIP(forwarded ?? '') ? forwarded : 'shared'
  const digest = value => createHmac('sha256', key).update(value).digest('hex')
  const account_key = digest(`account:${normalized}`)
  const { data, error } = await upstream.rpc('reserve_password_attempt', { account_key, source_key: digest(`source:${source}`) })
  if (error || !Number.isInteger(data)) return null
  if (data > 0) return { blocked: true }
  return { clear: () => upstream.rpc('clear_password_attempts', { account_key }) }
}
