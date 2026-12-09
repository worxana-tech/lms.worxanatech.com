import { createClient } from '@supabase/supabase-js'
import Link from 'next/link'

export const dynamic = 'force-dynamic'

async function getCatalogue() {
  const url = process.env.SUPABASE_URL
  const key = process.env.SUPABASE_PUBLISHABLE_KEY
  if (!url || !key) return { message: 'The course catalogue is awaiting setup.' }

  try {
    const db = createClient(url, key, { auth: { persistSession: false } })
    const { data, error } = await db.from('courses')
      .select('id,title,summary')
      .eq('status', 'published')
      .order('title')
      .order('id')
      .abortSignal(AbortSignal.timeout(5000))
    if (!error && Array.isArray(data)) return { courses: data }
    console.error('Course catalogue query failed', error?.code)
  } catch {
    console.error('Course catalogue connection failed')
  }
  return { message: 'The catalogue is temporarily unavailable. Please try again later.' }
}

export default async function Catalogue() {
  const { courses, message } = await getCatalogue()
  return <>
    <main id="main" className="shell">
      <p className="subject">ServiceNow training</p>
      <h1>Course catalogue</h1>
      {courses?.length ? <ul>{courses.map(course =>
        <li key={course.id}><h2><Link href={`/courses/${course.id}`}>{course.title}</Link></h2>{course.summary && <p>{course.summary}</p>}</li>
      )}</ul> : <p className="notice">{message || 'Courses will appear here as they are published.'}</p>}
    </main>
  </>
}
