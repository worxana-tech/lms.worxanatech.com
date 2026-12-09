export default function accountRateLimit() {
  // Continue to Next.js after Netlify applies the limit.
}

export const config = {
  path: ['/account', '/account/'],
  method: 'POST',
  rateLimit: {
    windowLimit: 120,
    windowSize: 60,
    aggregateBy: ['ip', 'domain'],
  },
}
