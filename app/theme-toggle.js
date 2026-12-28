'use client'

import { useEffect, useState } from 'react'
import { Icon } from './icons'

const COLORS = { light: '#eef0f7', dark: '#07070d' }

function currentTheme() {
  const chosen = document.documentElement.dataset.theme
  if (chosen === 'light' || chosen === 'dark') return chosen
  return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

function useTheme() {
  const [theme, setTheme] = useState(null)
  useEffect(() => {
    setTheme(currentTheme())
    const media = matchMedia('(prefers-color-scheme: dark)')
    const follow = () => { if (!document.documentElement.dataset.theme) setTheme(currentTheme()) }
    media.addEventListener('change', follow)
    return () => media.removeEventListener('change', follow)
  }, [])
  const next = theme === 'dark' ? 'light' : 'dark'
  function toggle() {
    document.documentElement.dataset.theme = next
    document.cookie = `theme=${next}; Path=/; Max-Age=31536000; SameSite=Lax`
    for (const meta of document.querySelectorAll('meta[name="theme-color"]')) meta.setAttribute('content', COLORS[next])
    setTheme(next)
  }
  return { theme, next, toggle }
}

export function ThemeToggle() {
  const { theme, next, toggle } = useTheme()
  return <button type="button" className="icon-button theme-toggle" onClick={toggle}
    aria-label={theme ? `Switch to ${next} theme` : 'Switch theme'} title={theme ? `Switch to ${next} theme` : undefined}>
    <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
  </button>
}

export function DarkModeItem() {
  const { theme, toggle } = useTheme()
  return <button type="button" role="menuitemcheckbox" aria-checked={theme === 'dark'} onClick={toggle}>
    <Icon name="moon" /><span>Dark mode</span><span className="menu-switch" aria-hidden="true" />
  </button>
}
