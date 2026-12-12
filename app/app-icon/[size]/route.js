import { brandIcon } from '../../brand-icon'

// PWA icons: /app-icon/192, /app-icon/512 and the full-bleed /app-icon/maskable.
const variants = {
  '192': [192, { inset: 0.1, rounded: true }],
  '512': [512, { inset: 0.1, rounded: true }],
  maskable: [512, { inset: 0.2 }],
}

export function generateStaticParams() {
  return Object.keys(variants).map(size => ({ size }))
}

export const dynamicParams = false

export async function GET(request, { params }) {
  const [pixels, options] = variants[(await params).size]
  return brandIcon(pixels, options)
}
