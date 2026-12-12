import { createClient } from '@supabase/supabase-js'
import { supabaseConnection } from '../lib/transport'
import { formatInr } from '../lib/money'
import { courseLength } from './course-length'

export async function getCatalogue() {
  const connection = supabaseConnection()
  if (!connection) return { message: 'The course catalogue is awaiting setup.' }

  try {
    const db = createClient(connection.url, connection.key, { auth: { persistSession: false } })
    const { data, error } = await db.from('courses')
      .select('id,title,summary,category,level,duration_minutes,price_paise,tax_basis_points,free_enrolment,thumbnail_url')
      .eq('status', 'published')
      .order('title')
      .order('id')
      .abortSignal(AbortSignal.timeout(5000))
    if (!error && Array.isArray(data)) return { courses: data.map(course => ({
      id: course.id, title: course.title, summary: course.summary, category: course.category, level: course.level,
      thumbnail: course.thumbnail_url || null,
      duration: courseLength(course.duration_minutes),
      price: course.price_paise ? `${formatInr(course.price_paise).replace(/\.00$/, '')}${course.tax_basis_points > 0 ? ' + tax' : ''}`
        : course.free_enrolment ? 'Free' : null,
    })) }
    console.error('Course catalogue query failed', error?.code)
  } catch {
    console.error('Course catalogue connection failed')
  }
  return { message: 'The catalogue is temporarily unavailable. Please try again later.' }
}
