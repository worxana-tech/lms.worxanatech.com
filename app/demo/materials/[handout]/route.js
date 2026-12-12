import { platformSettings } from '../../../../lib/platform-settings'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { demoModeEnabled } from '../../../../lib/demo-courses'

const handouts = { navigation: 'navigation.pdf', incident: 'incident.pdf' }

export async function GET(request, { params }) {
  const { brand } = await platformSettings()
  const { handout } = await params
  if (!demoModeEnabled() || !Object.hasOwn(handouts, handout)) {
    return new Response(null, { status: 404 })
  }
  const filename = handouts[handout]
  const bytes = await readFile(path.join(process.cwd(), 'app', 'demo', 'materials', filename))
  return new Response(bytes, { headers: {
    'Content-Type': 'application/pdf',
    'Content-Disposition': `attachment; filename="${brand.filename.toLowerCase()}-sample-${filename}"`,
    'Cache-Control': 'no-store',
  } })
}
