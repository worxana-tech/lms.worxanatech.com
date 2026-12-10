export function quizDeadline(expiresAt, serverNow, requestStarted, responseReceived) {
  const expiry = Date.parse(expiresAt)
  if (![expiry, serverNow, requestStarted, responseReceived].every(Number.isFinite) || responseReceived < requestStarted) {
    throw new Error('Invalid quiz clock sample')
  }
  // The server sample falls between sending the request and receiving its response.
  return expiry - serverNow + (requestStarted + responseReceived) / 2
}

export function quizSecondsLeft(deadline, monotonicNow) {
  return Math.max(0, Math.ceil((deadline - monotonicNow) / 1000))
}

export function submitExpiredQuiz(form, submitted) {
  if (submitted.current) return
  submitted.current = true
  form.requestSubmit()
  // Capture selected answers before disabling controls.
  for (const control of form.querySelectorAll('fieldset, button[type="submit"]')) control.disabled = true
}
