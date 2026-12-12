// Reads a learner's open attempt and signs any question images for a short time.
export async function loadQuizAttempt(client, sitting) {
  const { data, error } = await client.rpc('read_quiz_attempt', { sitting })
  if (error) return { error }
  const paths = [...new Set(data.questions.map(question => question.image_path).filter(Boolean))]
  if (paths.length) {
    const { data: signed } = await client.storage.from('quiz-media').createSignedUrls(paths, 3600)
    const urls = new Map((signed ?? []).filter(item => item.signedUrl).map(item => [item.path, item.signedUrl]))
    for (const question of data.questions) question.image_url = urls.get(question.image_path) ?? null
  }
  for (const question of data.questions) delete question.image_path
  return { data }
}

const CHOICE_KINDS = new Set(['single', 'multiple', 'true_false'])

// Turns submitted form fields into the answer shape the database expects for each question kind.
export function answerFromForm(question, form) {
  const values = form.getAll(question.id).map(value => String(value).trim()).filter(Boolean)
  if (CHOICE_KINDS.has(question.kind)) {
    const picks = [...new Set(values.filter(value => /^[1-5]$/.test(value)).map(Number))].sort((a, b) => a - b)
    return question.kind === 'multiple' ? picks : picks.slice(0, 1)
  }
  return values[0]?.slice(0, 2000) ?? ''
}
