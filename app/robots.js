import { trustedOrigin } from '../lib/transport'

export default function robots() {
  const origin = trustedOrigin(process.env.APP_URL)
  return {
    rules: { userAgent: '*', allow: '/', disallow: ['/dashboard', '/account', '/api'] },
    sitemap: origin ? origin + '/sitemap.xml' : undefined,
  }
}
