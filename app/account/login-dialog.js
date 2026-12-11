'use client'

import { useEffect, useRef, useState } from 'react'
import { usePathname } from 'next/navigation'
import Link from 'next/link'
import { submitAccount, startGoogleSignIn } from './actions'
import { AccountTurnstile } from './turnstile'

export function LoginDialog({ demo, google, siteKey }) {
  const dialog = useRef(null)
  const [mode, setMode] = useState('login')
  const pathname = usePathname()
  useEffect(() => { dialog.current?.close() }, [pathname])
  return <>
    <button className="nav-account login-trigger" type="button" onClick={() => dialog.current?.showModal()}>Log in</button>
    <noscript><Link href="/account">Log in</Link></noscript>
    <dialog className="login-dialog" ref={dialog} aria-labelledby="login-title">
      <div className="login-dialog-header">
        <div><p className="login-kicker">Worxana Learning Centre</p>
          <h2 id="login-title">{mode === 'login' ? 'Welcome back' : 'Create your account'}</h2></div>
        <button type="button" className="dialog-close" aria-label="Close" onClick={() => dialog.current?.close()}>×</button>
      </div>
      <div className="login-tabs">
        <button type="button" aria-pressed={mode === 'login'} onClick={() => setMode('login')}>Log in</button>
        <button type="button" aria-pressed={mode === 'signup'} onClick={() => setMode('signup')}>Sign up</button>
      </div>
      <form action={submitAccount.bind(null, mode)}>
        {mode === 'signup' && <label>Full name<input name="fullName" autoComplete="name" required maxLength={120} /></label>}
        <label>Email address<input type="email" name="email" autoComplete="email" required maxLength={254} /></label>
        <label>Password<input type="password" name="password" required
          autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
          minLength={mode === 'signup' ? 8 : undefined} maxLength={72} /></label>
        {mode === 'signup' && <label className="inline-check"><input type="checkbox" name="acceptPolicies" required />
          <span>I agree to the <Link href="/terms" onClick={() => dialog.current?.close()}>Terms</Link> and <Link href="/privacy" onClick={() => dialog.current?.close()}>Privacy Policy</Link>.</span></label>}
        {siteKey && <AccountTurnstile key={mode} siteKey={siteKey} />}
        <button className="button" type="submit">{mode === 'login' ? 'Log in' : 'Create account'}</button>
      </form>
      {google && <form className="subsection auth-alternate" action={startGoogleSignIn}>
        <button className="button" type="submit">Continue with Google</button>
      </form>}
      <div className="dialog-links">
        {mode === 'login' && <Link href="/account?mode=forgot" onClick={() => dialog.current?.close()}>Forgot password?</Link>}
        <Link href="/dashboard" onClick={() => dialog.current?.close()}>Open dashboard</Link>
        {demo && <Link href="/demo/roles" onClick={() => dialog.current?.close()}>Try demo accounts</Link>}
      </div>
    </dialog>
  </>
}
