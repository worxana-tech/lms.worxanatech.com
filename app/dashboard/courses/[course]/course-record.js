import 'server-only'
import { cache } from 'react'
import { getAccountSession, isRecordId } from '../../../../lib/course-access'

// One read per request, shared by the page title and the page. Anyone but staff gets nothing.
export const loadCourse = cache(async id => {
  if (!isRecordId(id)) return { data: null }
  const { client, role } = await getAccountSession()
  if (!['admin', 'super_admin'].includes(role)) return { data: null }
  return client.from('courses').select('*').eq('id', id).maybeSingle()
})

export async function courseTitle(id, page) {
  const { role } = await getAccountSession()
  if (page === 'Price' && role !== 'super_admin') return { title: 'Page not found' }
  const { data } = await loadCourse(id)
  return { title: data ? page + ' · ' + data.title : 'Page not found' }
}
