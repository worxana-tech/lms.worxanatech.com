import { getCatalogue } from '../catalogue-data'

export async function suggestions(client) {
  const [catalogue, excluded] = await Promise.all([getCatalogue(), client.rpc('suggestion_exclusions')])
  if (excluded.error || !Array.isArray(excluded.data)) return null
  const hidden = new Set(excluded.data)
  return { courses: catalogue.courses?.filter(course => !hidden.has(course.id)) }
}
