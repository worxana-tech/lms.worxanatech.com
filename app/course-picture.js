export function CoursePicture({ title, category, src, loading = 'lazy' }) {
  if (src) return <img src={src} width="640" height="360" alt="" loading={loading} decoding="async" referrerPolicy="no-referrer" />
  const words = title.trim().split(/\s+/)
  const initials = words.length > 1 ? words.slice(0, 3).map(word => Array.from(word)[0]).join('') : words[0].slice(0, 2)
  const hue = Array.from(category || title).reduce((sum, char) => (sum * 31 + char.codePointAt(0)) % 360, 0)
  return <span className="course-monogram" style={{ '--hue': hue }} aria-hidden="true">{initials.toUpperCase()}</span>
}
