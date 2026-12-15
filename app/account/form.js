'use client'

import { accountErrors } from './validation'
import { useBrand } from '../brand-context'

import Link from 'next/link'
import { useActionState, useState, useEffect, useRef } from 'react'
import { useFormStatus } from 'react-dom'
import { AccountTurnstile } from './turnstile'

export const accountMessages = {
  'email-invalid': 'Enter a valid email address.',
  'name-invalid': 'Enter your full name.',
  'password-invalid': 'Check your password and try again.',
  'password-short': 'Use at least 8 characters.',
  policies: 'Accept the Terms and Privacy Policy to continue.',
  unavailable: 'Account services are temporarily unavailable. Please try again later.',
  inactive: short => 'This account is deactivated. Contact ' + short + ' if you need help.',
  'rate-limited': 'Too many account requests. Wait a minute and try again.',
  'captcha-required': 'Complete the security check and try again.',
  'login-error': 'Sign-in failed. Check your email and password, and confirm your email if you just registered.',
  'google-error': 'Google sign-in couldn’t finish. Try again or sign in with your email and password.',
  'request-error': 'We couldn’t complete the request. Check the details and try again.',
  sent: 'If registration can proceed, check your inbox for a confirmation link.',
  'recovery-sent': 'If the email belongs to an account, a reset link will arrive shortly.',
  'link-error': 'This link is invalid or has expired. Request a new link and open it in the same browser.',
}

export function AccountSubmit({ children, busy, secondary = false }) {
  const { pending } = useFormStatus()
  return <button type="submit" className={secondary ? 'button secondary' : 'button'} disabled={pending}>
    {pending ? busy : children}
  </button>
}

export function AccountForm({ mode, action, form, forgotHref, siteKey, initialStatus, permalink }) {
  const brand = useBrand()
  const [state, submit] = useActionState(action, { status: initialStatus }, permalink)
  const [visible, showPassword] = useState(false)
  const [local, setLocal] = useState(null)
  const errors = local ?? state.errors ?? {}
  const alert = useRef(null)
  useEffect(() => { if (local || state.errors) alert.current?.focus() }, [local, state])
  function validate(event) {
    const issues = accountErrors(mode, new FormData(event.currentTarget))
    if (Object.keys(issues).length) {
      event.preventDefault()
      setLocal(issues)
    } else setLocal(null)
  }
  const terms = mode === 'terms'
  const passwordHint = mode === 'signup' || mode === 'reset'
  const success = ['sent', 'recovery-sent'].includes(state.status)
  const entry = Object.hasOwn(accountMessages, state.status) ? accountMessages[state.status] : ''
  const message = typeof entry === 'function' ? entry(brand.short) : entry
  const errorId = field => errors[field] ? 'error-' + field : state.field === field ? 'account-feedback' : undefined
  function feedback(field) {
    if (errors[field]) return <p id={'error-' + field} className="field-warning">{errors[field]}</p>
    if (local || !message || state.field !== field) return null
    return <p id="account-feedback" className={'account-feedback' + (success ? ' success' : '')} role={success ? 'status' : 'alert'}>{message}</p>
  }
  return <form action={submit} noValidate onSubmit={validate} className="centre-auth-form">
    {Object.keys(errors).length > 0 && <div className="setup-errors" ref={alert} role="alert" tabIndex={-1}>
      <strong>Check these items</strong><ul>{Object.entries(errors).map(([key, issue]) =>
        <li key={key}><a href={'#account-' + key} onClick={e => { e.preventDefault(); document.getElementById('account-' + key)?.focus() }}>{issue}</a></li>)}</ul>
    </div>}
    {feedback(undefined)}
    {mode === 'signup' && <div>
      <label htmlFor="account-name">Full name</label>
      <input id="account-name" name="fullName" autoComplete="name" required maxLength={120} defaultValue={state.fullName}
        aria-invalid={Boolean(errorId('name')) || undefined} aria-describedby={errorId('name')} />
      {feedback('name')}
    </div>}
    {mode !== 'reset' && !terms && <div>
      <label htmlFor="account-email">Email address</label>
      <input id="account-email" type="email" name="email" autoComplete="email" required maxLength={254} defaultValue={state.email}
        aria-invalid={Boolean(errorId('email')) || undefined} aria-describedby={errorId('email')} />
      {feedback('email')}
    </div>}
    {mode !== 'forgot' && !terms && <div>
      <div className="password-label">
        <label htmlFor="account-password">{mode === 'reset' ? 'New password' : 'Password'}</label>
        {mode === 'login' && <Link href={forgotHref}>Forgot password?</Link>}
      </div>
      <div className="password-field">
        <input id="account-password" type={visible ? 'text' : 'password'} name="password" required
          autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
          aria-invalid={Boolean(errorId('password')) || undefined}
          aria-describedby={[passwordHint && 'password-hint', errorId('password')].filter(Boolean).join(' ') || undefined}
          minLength={passwordHint ? 8 : undefined} maxLength={72} />
        <button type="button" onClick={() => showPassword(!visible)} aria-controls="account-password">
          {visible ? 'Hide' : 'Show'}<span className="sr-only"> password</span>
        </button>
      </div>
      {passwordHint && <p className="hint" id="password-hint">Use at least 8 characters.</p>}
      {feedback('password')}
    </div>}
    {siteKey && mode !== 'reset' && !terms && <AccountTurnstile key={state.attempt} siteKey={siteKey} />}
    {(mode === 'signup' || terms) && <div>
      <label className="inline-check">
        <input id="account-policies" type="checkbox" name="acceptPolicies" aria-invalid={Boolean(errorId("policies")) || undefined} required aria-describedby={errorId('policies')} />
        <span>I agree to {brand.short}’s <Link href="/terms">Terms</Link> and <Link href="/privacy">Privacy Policy</Link>.</span>
      </label>
      {feedback('policies')}
    </div>}
    <AccountSubmit busy={form.busy}>{form.button}</AccountSubmit>
  </form>
}
