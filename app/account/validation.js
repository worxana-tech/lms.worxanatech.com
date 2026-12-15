export function accountErrors(mode, form) {
  const errors = {}
  const email = String(form.get('email') || '').trim()
  const name = String(form.get('fullName') || '').trim()
  const password = String(form.get('password') || '')
  if (mode === 'signup' && (!name || name.length > 120)) errors.name = 'Enter your full name.'
  if (!['terms','reset'].includes(mode) && (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254))
    errors.email = 'Enter a valid email address.'
  if (!['forgot','terms'].includes(mode)) {
    if (!password) errors.password = 'Enter your password.'
    else if (mode !== 'login' && password.length < 8) errors.password = 'Use at least 8 characters.'
    else if (new TextEncoder().encode(password).length > 72) errors.password = 'Use a shorter password (72 bytes or fewer).'
  }
  if (['terms','signup'].includes(mode) && form.get('acceptPolicies') !== 'on')
    errors.policies = 'Accept the Terms and Privacy Policy to continue.'
  return errors
}
