import { isProductionDeployment } from './lib/transport.js'

export default {
  experimental: { serverActions: { bodySizeLimit: '5mb' } },
  async headers() {
    const keys = [
      { key: 'Content-Security-Policy', value: "frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'" },
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
      { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
    ]
    if (isProductionDeployment()) {
      keys.push({ key: 'Strict-Transport-Security', value: 'max-age=31536000' })
    }
    return [{ source: '/:path*', headers: keys }]
  },
}
