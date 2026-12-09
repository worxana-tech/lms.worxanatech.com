import { createClient } from 'npm:@supabase/supabase-js@2.120.0'

const recordId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const privateHeaders = { 'Cache-Control': 'private, no-store' }
const authOptions = { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false }

Deno.serve(async request => {
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { ...privateHeaders, Allow: 'POST' } })
  const jwt = request.headers.get('Authorization')?.match(/^Bearer (\S+)$/i)?.[1]
  if (!jwt) return new Response(null, { status: 401, headers: privateHeaders })

  let course, lesson
  try {
    const input = await request.json()
    course = input?.course
    lesson = input?.lesson
  } catch {
    return new Response(null, { status: 400, headers: privateHeaders })
  }
  if (typeof course !== 'string' || typeof lesson !== 'string' || !recordId.test(course) || !recordId.test(lesson)) {
    return new Response(null, { status: 400, headers: privateHeaders })
  }

  const url = Deno.env.get('SUPABASE_URL')
  const publishable = Deno.env.get('SUPABASE_ANON_KEY')
  const secret = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !publishable || !secret) return new Response(null, { status: 503, headers: privateHeaders })
  const learner = createClient(url, publishable, { auth: authOptions, global: { headers: { Authorization: `Bearer ${jwt}` } } })
  const identity = await learner.auth.getUser(jwt)
  if (!identity.data.user || identity.error) return new Response(null, { status: 401, headers: privateHeaders })

  const [file, entitlement] = await Promise.all([
    learner.from('lessons').select('handout_version').eq('course_id', course).eq('id', lesson)
      .eq('published', true).eq('is_special', true).eq('has_handout', true).maybeSingle(),
    learner.rpc('has_lesson_access', { course, lesson }),
  ])
  if (!file.data || file.error || !entitlement.data || entitlement.error) return new Response(null, { status: 404, headers: privateHeaders })

  const storage = createClient(url, secret, { auth: authOptions }).storage.from('course-handouts')
  const path = `${course}/${lesson}/${file.data.handout_version ?? 'handout'}.pdf`
  const content = await storage.download(path, { cacheNonce: crypto.randomUUID() })
  if (!content.data || content.error) return new Response(null, { status: 404, headers: privateHeaders })

  const access = await learner.rpc('has_lesson_access', { course, lesson })
  if (!access.data || access.error) return new Response(null, { status: 404, headers: privateHeaders })
  return new Response(content.data, { headers: { ...privateHeaders, 'Content-Type': 'application/pdf', 'X-Content-Type-Options': 'nosniff' } })
})
