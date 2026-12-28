// Super Admin fills these in. An empty address is never shown.
export const socialNetworks = [
  { field: 'social_linkedin', name: 'LinkedIn', icon: 'linkedin', host: 'linkedin\\.com', example: 'https://www.linkedin.com/…' },
  { field: 'social_instagram', name: 'Instagram', icon: 'instagram', host: 'instagram\\.com', example: 'https://www.instagram.com/…' },
  { field: 'social_youtube', name: 'YouTube', icon: 'youtube', host: '(youtube\\.com|youtu\\.be)', example: 'https://www.youtube.com/…' },
  { field: 'social_facebook', name: 'Facebook', icon: 'facebook', host: 'facebook\\.com', example: 'https://www.facebook.com/…' },
]

// The database has the same rule in 202612280001_social_links.sql.
export function socialError(field, value) {
  const network = socialNetworks.find(item => item.field === field)
  if (!network || !value) return null
  const valid = new RegExp(`^https://([a-z0-9-]+\\.)*${network.host}(/[^\\s"'<>]*)?$`).test(value)
  return valid ? null : `${network.name} must be a full ${network.example} address.`
}
