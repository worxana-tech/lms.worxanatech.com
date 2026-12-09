'use client'

import { useRef } from 'react'
import Script from 'next/script'

export function AccountTurnstile({ siteKey }) {
  const container = useRef(null)
  return <>
    <div ref={container} aria-label="Security check" />
    <Script src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit" strategy="afterInteractive"
      onReady={() => {
        if (container.current && !container.current.hasChildNodes()) {
          window.turnstile?.render(container.current, { sitekey: siteKey, appearance: 'interaction-only' })
        }
      }} />
  </>
}
