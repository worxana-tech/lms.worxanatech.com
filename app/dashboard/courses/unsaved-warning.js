'use client'

import { useCallback, useEffect, useRef } from 'react'

// Asks before a link, Back or a reload drops typed changes. Call the returned function just before leaving on purpose.
export function useUnsavedWarning(dirty, question = 'Discard unsaved changes?') {
  const released = useRef(false)
  useEffect(() => {
    if (!dirty) return
    released.current = false
    const leave = e => {
      if (released.current) return
      e.preventDefault()
      e.returnValue = ''
    }
    const click = e => {
      const link = e.target.closest('a[href]')
      if (!link || e.target.closest('.setup-errors')) return
      if (confirm(question)) return released.current = true
      e.preventDefault()
      e.stopPropagation()
    }
    const traverse = e => {
      if (e.navigationType === 'traverse' && e.destination.sameDocument && e.cancelable && !confirm(question)) e.preventDefault()
    }
    window.navigation?.addEventListener('navigate', traverse)
    window.addEventListener('beforeunload', leave)
    document.addEventListener('click', click, true)
    return () => {
      window.navigation?.removeEventListener('navigate', traverse)
      window.removeEventListener('beforeunload', leave)
      document.removeEventListener('click', click, true)
    }
  }, [dirty, question])
  return useCallback(() => { released.current = true }, [])
}
