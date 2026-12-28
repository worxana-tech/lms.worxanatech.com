import { platformSettings } from '../../lib/platform-settings'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { signOut, startGoogleSignIn, submitAccount } from './actions'
import { AccountForm, AccountSubmit } from './form'
import { Icon } from '../icons'
import { demoModeEnabled } from '../../lib/demo-courses'
import { accountCaptcha } from '../../lib/account-captcha'
import { getAccountSession } from '../../lib/course-access'
import { accountPath, accountReturnTo } from '../../lib/account-navigation'
import { googleSignInEnabled, resetEmailEnabled } from '../../lib/transport'

const forms = {
  login: { title: 'Sign in', button: 'Sign in', busy: 'Signing in…' },
  signup: { title: 'Create account', button: 'Create account', busy: 'Creating account…' },
  forgot: { title: 'Reset your password', button: 'Send reset link', busy: 'Sending link…' },
  reset: { title: 'Choose a new password', button: 'Save password', busy: 'Saving password…' },
  terms: { title: 'Finish creating your account', button: 'Accept and continue', busy: 'Saving…' },
}

export async function generateMetadata({ searchParams }) {
  const { mode } = await searchParams
  return {
    title: forms[typeof mode === 'string' && Object.hasOwn(forms, mode) ? mode : 'login'].title,
    description: 'Sign in or create an account to open your courses, live classes and certificates.',
  }
}

export default async function AccountPage({ searchParams }) {
  const { brand, support_email: email, support_phone: phone } = await platformSettings()
  const query = await searchParams
  const mode = typeof query.mode === 'string' && Object.hasOwn(forms, query.mode) ? query.mode : 'login'
  const next = accountReturnTo(query.next)
  const { user, termsRequired } = await getAccountSession()
  if (user && termsRequired && mode !== 'terms') redirect(accountPath({ mode: 'terms', next }))
  if (user && (mode === 'login' || mode === 'signup' || (mode === 'terms' && !termsRequired))) redirect(next || '/dashboard')
  if (!user && mode === 'terms') redirect(accountPath({ next }))
  if (!user && mode === 'reset') redirect(accountPath({ mode: 'forgot', status: 'link-error', next }))

  const form = forms[mode]
  const signIn = accountPath({ next })
  const forgot = accountPath({ mode: 'forgot', next })
  const manualReset = mode === 'forgot' && !resetEmailEnabled()
  const showGoogle = ['login', 'signup'].includes(mode) && googleSignInEnabled()
  return <main id="main" className="shell auth-layout centre-auth">
    <section className="panel auth-panel" aria-labelledby="account-title">
      <h1 id="account-title">{form.title}</h1>
      {manualReset ? <div className="centre-auth-form reset-support">
        {query.status === 'link-error' && <p className="account-feedback" role="alert">This link is invalid or has expired.</p>}
        <p>Contact {brand.short} support to reset your password.</p>
        <p>Staff can verify your identity by phone and send a private reset link on WhatsApp.</p>
        <div>
          <a href={'mailto:' + email}>{email}</a>
          {phone && <a href={'tel:' + phone.replace(/[^+0-9]/g, '')}>{phone}</a>}
        </div>
      </div> : <AccountForm key={mode + ':' + next + ':' + query.status} mode={mode} form={form} action={submitAccount.bind(null, mode, next)}
        initialStatus={typeof query.status === 'string' ? query.status : undefined} siteKey={accountCaptcha().siteKey}
        forgotHref={forgot} permalink={accountPath({ mode, next })} />}
      {showGoogle && <form className="centre-google auth-alternate" action={startGoogleSignIn.bind(null, mode, next)}>
        <AccountSubmit secondary busy="Opening Google…">Continue with Google</AccountSubmit>
      </form>}
      {mode === 'login' && <p className="auth-switch">New to {brand.short}? <Link href={accountPath({ mode: 'signup', next })}>Create account</Link></p>}
      {mode === 'signup' && <p className="auth-switch">Already have an account? <Link href={signIn}>Sign in</Link></p>}
      {mode === 'forgot' && <>
        <p className="auth-switch"><Link href={signIn}>Back to sign in</Link></p>
        {!manualReset && <details className="auth-help"><summary>Need help?</summary>
          <p>If your email doesn’t arrive, <Link href="/contact">contact {brand.short}</Link>. Staff can verify your identity by phone and send a private reset link on WhatsApp.</p>
        </details>}
      </>}
      {mode === 'reset' && <p className="auth-switch"><Link href={forgot}>Request a new reset link</Link></p>}
      {mode === 'terms' && <form action={signOut} className="centre-google auth-alternate"><AccountSubmit secondary busy="Signing out…">Sign out</AccountSubmit></form>}
      {mode === 'login' && demoModeEnabled() && <p className="auth-switch"><Link href="/demo/roles">Try demo accounts</Link></p>}
      {['login', 'signup'].includes(mode) && <p className="auth-practice"><Link href="/practice">Explore free practice cases</Link></p>}
    </section>
    <aside className="auth-art" aria-label={brand.full}>
      <span className="auth-orb" aria-hidden="true" />
      <p className="eyebrow">{brand.full}</p>
      <p className="auth-headline">Keep learning.<br /><span>Move forward.</span></p>
      <p className="auth-points">
        <span><Icon name="video" />Live classes and class recordings</span>
        <span><Icon name="clipboard" />Assessments that track your progress</span>
        <span><Icon name="award" />Certificates you can share</span>
      </p>
    </aside>
  </main>
}
