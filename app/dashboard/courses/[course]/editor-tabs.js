'use client'

import { useLayoutEffect, useRef } from 'react'

export function EditorTabs({ active, children }) {
  const ref = useRef(null)
  useLayoutEffect(() => {
    const nav = ref.current
    const tab = nav.querySelector('[aria-current="page"]')
    const edges = () => {
      nav.toggleAttribute('data-left', nav.scrollLeft > 1)
      nav.toggleAttribute('data-end', nav.scrollLeft + nav.clientWidth >= nav.scrollWidth - 1)
    }
    const reveal = () => {
      if (tab && nav.scrollWidth > nav.clientWidth && window.matchMedia('(width < 640px)').matches) {
        // Move only this strip. Jumping the page would lose the editor's scroll position.
        const item = tab.getBoundingClientRect()
        const strip = nav.getBoundingClientRect()
        nav.scrollLeft += item.left - strip.left + (item.width - strip.width) / 2
      }
      edges()
    }
    reveal()
    const observer = new ResizeObserver(reveal)
    observer.observe(nav)
    if (tab) observer.observe(tab)
    nav.addEventListener('scroll', edges, { passive: true })
    return () => {
      observer.disconnect()
      nav.removeEventListener('scroll', edges)
    }
  }, [active])

  return <nav ref={ref} className="staff-section-nav course-editor-tabs" aria-label="Course editor sections">
    {children}
  </nav>
}
