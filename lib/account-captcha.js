import { isProductionDeployment } from './transport'

export function accountCaptcha() {
  const mode = process.env.AUTH_CAPTCHA
  if (mode === 'off') return { available: true, siteKey: undefined }

  const siteKey = process.env.TURNSTILE_SITE_KEY?.trim() || undefined
  if (mode && mode !== 'turnstile') return { available: false, siteKey: undefined }
  return { available: Boolean(siteKey) || (!mode && !isProductionDeployment()), siteKey }
}
