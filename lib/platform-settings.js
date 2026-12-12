import 'server-only'
import { cache } from 'react'
import { unstable_cache } from 'next/cache'
import { createClient } from '@supabase/supabase-js'
import { supabaseConnection } from './transport'
import { defaults, brandOf } from './platform-fields'

export const platformTag = 'platform-settings'

const readRow = unstable_cache(async origin => {
  const { key } = supabaseConnection()
  const db = createClient(origin, key, { auth: { persistSession: false, autoRefreshToken: false } })
  const { data, error } = await db.from('platform_settings').select('*').eq('singleton', true)
    .abortSignal(AbortSignal.timeout(5000)).single()
  if (error || !data?.short_name) throw new Error('Platform settings unavailable')
  return data
}, ['public-platform-v1'], { tags: [platformTag], revalidate: 3600 })

// Never cache an outage or put deployment values into the public cache.
export const platformSettings = cache(async () => {
  const connection = supabaseConnection()
  let row = defaults, unavailable = false
  if (connection) {
    try { row = { ...defaults, ...await readRow(connection.url) } }
    catch { unavailable = true }
  }
  const url = path => path ? connection.url + '/storage/v1/object/public/platform-media/' + path : null
  const brand = { ...brandOf(row), logo: url(row.logo_path), darkLogo: url(row.dark_logo_path) }
  return { ...row, brand, qrUrl: url(row.qr_path), unavailable }
})
