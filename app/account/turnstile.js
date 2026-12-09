'use client'

import { useEffect, useRef } from 'react'
import Script from 'next/script'

export function AccountTurnstile({ siteKey }) {
  const container = useRef(null)
  const widget = useRef(null)
  useEffect(() => () => {
    if (widget.current !== null) window.turnstile?.remove(widget.current)
    widget.current = null
  }, [])
  return <>
    <div ref={container} aria-label="Security check" />
    <Script src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit" strategy="afterInteractive"
      onReady={() => {
        if (container.current && widget.current === null && window.turnstile) {
          widget.current = window.turnstile.render(container.current, { sitekey: siteKey, appearance: 'interaction-only' })
        }
      }} />
  </>
}
