import { PublicCourseTabs } from '../section-tabs'
import { CatalogueBrowser } from '../catalogue-browser'
import { getCatalogue } from '../catalogue-data'
import { demoModeEnabled, getDemoCourses, learningPaths } from '../../lib/demo-courses'

export const dynamic = 'force-dynamic'

export const metadata = { title: 'Courses', description: 'Browse ServiceNow courses by level, with prices, length and what each one covers.' }

export default async function Catalogue({ searchParams }) {
  const demo = demoModeEnabled()
  const { courses, message } = demo ? { courses: getDemoCourses() } : await getCatalogue()
  const query = await searchParams
  const selected = demo && learningPaths.some(path => path.id === query.path) ? query.path : ''
  return <main id="main" className="shell workspace-page catalogue-page">
    <PublicCourseTabs />
    <CatalogueBrowser key={selected} courses={courses ?? []} paths={learningPaths} initialPath={selected} message={message} demo={demo} />
  </main>
}
