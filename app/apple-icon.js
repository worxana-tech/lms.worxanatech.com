import { brandIcon } from './brand-icon'

export const size = { width: 180, height: 180 }
export const contentType = 'image/png'

export default function AppleIcon() {
  return brandIcon(180, { inset: 0.08 })
}
