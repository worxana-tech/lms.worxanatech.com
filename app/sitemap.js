import { trustedOrigin } from '../lib/transport'
import { getCatalogue } from './catalogue-data'

export const dynamic = 'force-dynamic'

export default async function sitemap() {
  const origin = trustedOrigin(process.env.APP_URL)
  if (!origin) return []
  const { courses } = await getCatalogue()
  const paths = ['/', '/catalogue', '/learning-paths', '/practice', '/certificates', ...(courses ?? []).map(course => '/courses/' + course.id)]
  return paths.map(path => ({ url: origin + path }))
}
