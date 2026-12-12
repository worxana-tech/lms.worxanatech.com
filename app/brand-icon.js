import { ImageResponse } from 'next/og'

// Renders the Worxana "W" app icon as a PNG. `inset` keeps the mark inside the maskable safe zone.
export function brandIcon(size, { inset = 0.2, rounded = false } = {}) {
  const mark = Math.round(size * (1 - inset * 2))
  return new ImageResponse(
    <div style={{
      width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center',
      borderRadius: rounded ? size * 0.29 : 0,
      background: 'linear-gradient(140deg, #8b7bff 0%, #6246ea 55%, #14b8a6 100%)',
    }}>
      <svg width={mark} height={mark} viewBox="0 0 48 48">
        <path d="M12.5 16.5 17.8 32l6.2-12.4L30.2 32l5.3-15.5" fill="none" stroke="#fff" strokeWidth="3.8" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </div>,
    { width: size, height: size },
  )
}
