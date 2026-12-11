import Link from 'next/link'
import { redirect } from 'next/navigation'
import { acceptAccountPolicies, signOut, startGoogleSignIn, submitAccount } from './actions'
import { demoModeEnabled } from '../../lib/demo-courses'
import { AccountTurnstile } from './turnstile'
import { accountCaptcha } from '../../lib/account-captcha'
import { requireLearnerSession } from '../../lib/course-access'
import { googleSignInEnabled } from '../../lib/transport'
import { Icon } from '../icons'

const forms = {
  login: { title: 'Sign in', button: 'Sign in' },
  signup: { title: 'Create your account', button: 'Create account' },
  forgot: { title: 'Reset your password', button: 'Send a reset link' },
  reset: { title: 'Choose a new password', button: 'Save password' },
  terms: { title: 'Finish creating your account', button: 'Accept and continue' },
}
const messages = {
  invalid: 'Check the email address and password and try again.',
  policies: 'Read and accept the Terms and Privacy Policy to create an account.',
  unavailable: 'Account services are temporarily unavailable. Please try again later.',
  inactive: 'This account is deactivated. Contact Worxana if you need help.',
  'rate-limited': 'Too many account requests. Wait a minute and try again.',
  'captcha-required': 'Complete the security check and try again.',
  'login-error': 'Sign-in failed. Check your email and password, and confirm your email if you just registered.',
  'google-error': 'Google sign-in couldn’t finish. Try again or use your LMS email and password.',
  'request-error': 'We couldn’t complete the request. Check the details or try again in a few minutes.',
  sent: 'If registration can proceed, check your inbox for a confirmation link.',
  'recovery-sent': 'If the email belongs to an account, a reset link will arrive shortly.',
  'link-error': 'This link is invalid or has expired. Try again from the same browser or request a new link.',
}

export default async function AccountPage({ searchParams }) {
  const query = await searchParams
  const mode = typeof query.mode === 'string' && Object.hasOwn(forms, query.mode) ? query.mode : 'login'
  const acceptingTerms = mode === 'terms'
  if (acceptingTerms) {
    const { termsRequired } = await requireLearnerSession(false, { allowPendingTerms: true })
    if (!termsRequired) redirect('/dashboard')
  }
  const message = typeof query.status === 'string' && Object.hasOwn(messages, query.status)
    ? messages[query.status] : undefined
  const form = forms[mode]
  const { siteKey } = accountCaptcha()
  const showGoogle = ['login', 'signup'].includes(mode) && googleSignInEnabled()
  return <main id="main" className="shell auth-layout">
    <aside className="auth-art" aria-label="Worxana Learning Centre">
      <span className="auth-orb" aria-hidden="true" />
      <p className="eyebrow">Worxana Learning Centre</p>
      <p className="auth-headline">Keep learning.<br /><span>Move forward.</span></p>
      <p className="auth-points">
        <span><Icon name="video" />Live classes and class recordings</span>
        <span><Icon name="clipboard" />Assessments that track your progress</span>
        <span><Icon name="award" />Certificates you can share</span>
      </p>
      <Link href="/#catalogue">Explore training <span aria-hidden="true">→</span></Link>
    </aside>
    <section className="panel auth-panel" aria-labelledby="account-title">
      <h1 id="account-title">{form.title}</h1>
      {message && <p role="status" className="notice">{message}</p>}
      {mode === 'forgot' && <p className="notice">If you do not receive an email, contact Worxana for help. After verifying you by phone, staff can send a reset link privately on WhatsApp. <Link href="/contact">Contact Worxana</Link></p>}
      <form action={acceptingTerms ? acceptAccountPolicies : submitAccount.bind(null, mode)}>
        {mode === 'signup' && <label>Full name
          <input name="fullName" autoComplete="name" required maxLength={120} />
        </label>}
        {mode !== 'reset' && !acceptingTerms && <label>Email address
          <input type="email" name="email" autoComplete="email" required maxLength={254} />
        </label>}
        {mode !== 'forgot' && !acceptingTerms && <label>{mode === 'reset' ? 'New password' : 'Password'}
          <input type="password" name="password" required
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            minLength={mode === 'login' ? undefined : 8} maxLength={72} />
        </label>}
        {['signup', 'reset'].includes(mode) && <p className="hint">Use at least 8 characters.</p>}
        {siteKey && mode !== 'reset' && !acceptingTerms && <AccountTurnstile siteKey={siteKey} key={`${mode}:${typeof query.check === 'string' ? query.check : ''}`} />}
        {(mode === 'signup' || acceptingTerms) && <label className="inline-check"><input type="checkbox" name="acceptPolicies" required />
          <span>I agree to Worxana’s <Link href="/terms">Terms</Link> and <Link href="/privacy">Privacy Policy</Link>.</span>
        </label>}
        <button className="button" type="submit">{form.button}</button>
      </form>
      {showGoogle && <form className="subsection auth-alternate" action={startGoogleSignIn}>
        <button className="button" type="submit">Continue with Google</button>
      </form>}
      {acceptingTerms && <form className="subsection auth-alternate" action={signOut}>
        <button className="button" type="submit">Sign out</button>
      </form>}
      <div className="account-links">
        {mode !== 'login' && !acceptingTerms && <Link href="/account">Back to sign in</Link>}
        {mode === 'login' && <>
          <Link href="/account?mode=signup">Create an account</Link>
          <Link href="/account?mode=forgot">Forgot your password?</Link>
          {demoModeEnabled() && <Link href="/demo/roles">Try the demo accounts</Link>}
        </>}
      </div>
    </section>
    <aside className="auth-art account-practice" aria-label="Free practice">
      <p className="auth-headline">New to the service desk?</p>
      <p>Try a short case and get feedback before creating an account.</p>
      <Link href="/practice">Explore free cases →</Link>
    </aside>
  </main>
}
