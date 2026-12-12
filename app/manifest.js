import { platformSettings } from '../lib/platform-settings'
export const dynamic = 'force-dynamic'

export default async function manifest() {
  const { brand } = await platformSettings()
  return {
    name: brand.full,
    short_name: brand.short,
    description: 'ServiceNow courses, live classes and certificates from ' + brand.organisation + '.',
    id: '/',
    start_url: '/dashboard',
    scope: '/',
    display: 'standalone',
    orientation: 'portrait',
    background_color: '#eef0f7',
    theme_color: '#6246ea',
    categories: ['education'],
    icons: [
      { src: '/icon.svg', sizes: 'any', type: 'image/svg+xml' },
      { src: '/app-icon/192', sizes: '192x192', type: 'image/png' },
      { src: '/app-icon/512', sizes: '512x512', type: 'image/png' },
      { src: '/app-icon/maskable', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
    shortcuts: [
      { name: 'My courses', url: '/dashboard/learning' },
      { name: 'Certificates', url: '/dashboard/certificates' },
    ],
  }
}
