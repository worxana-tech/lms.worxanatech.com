import { createClient } from '@supabase/supabase-js'
import { supabaseConnection } from '../../../lib/transport'

export const dynamic = 'force-dynamic'

// No service key or session. Postgres checks the age again at deletion time.
export async function GET() {
  const connection = supabaseConnection()
  if (!connection) return new Response(null, { status: 503 })
  const client = createClient(connection.url, connection.key, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  for (let batch = 0; batch < 10; batch++) {
    const { data: keys, error } = await client.rpc('expired_quiz_sources')
    if (error || !keys) return new Response(null, { status: 503 })
    if (!keys.length) break
    const removed = await client.storage.from('quiz-imports').remove(keys)
    if (removed.error || !removed.data?.length) return new Response(null, { status: 503 })
    if (keys.length < 500) break
  }
  return new Response(null, { status: 204 })
}
