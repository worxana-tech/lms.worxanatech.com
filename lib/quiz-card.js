export const types = { single: 'Choice', true_false: 'True/False', short_text: 'Text', number: 'Number' }

export function newCard(kind, id, position) {
  return {
    id,
    kind,
    position,
    prompt: '',
    choices: kind === 'true_false' ? ['True', 'False'] : kind === 'single' ? ['', ''] : [],
    marks: '',
    explanation: '',
    model_answer: '',
    number_answer: '',
    number_tolerance: '',
    correct_choices: [],
    active: true,
    image_path: null,
  }
}

export function cardErrors(card, survey = false) {
  const errors = {}
  const { kind, choices, correct_choices: correct } = card
  const numeric = (v, max, scale) =>
    v != null &&
    String(v).trim() !== '' &&
    Number.isFinite(Number(v)) &&
    Math.abs(Number(v)) <= max &&
    Math.abs(Math.round(v * scale) - v * scale) < 1e-4
  if (!Object.hasOwn(types, kind) && kind !== 'multiple') errors.kind = 'Choose the question type.'
  if (typeof card.prompt !== 'string' || !card.prompt.trim() || card.prompt.trim().length > 1000)
    errors.prompt = 'Enter a question of up to 1,000 characters.'
  if (!numeric(card.marks, 1000, 100) || Number(card.marks) <= 0)
    errors.marks = 'Enter 0.01 to 1,000 points with up to two decimal places.'
  if (['single', 'multiple', 'true_false'].includes(kind)) {
    if (
      !Array.isArray(choices) ||
      choices.length < 2 ||
      choices.length > 5 ||
      (kind === 'true_false' && choices.length !== 2)
    )
      errors.choices = 'Give 2 to 5 choices.'
    else {
      const used = new Set()
      choices.forEach((v, i) => {
        const value = typeof v === 'string' ? v.trim().toLowerCase() : ''
        if (!value || value.length > 300) errors['choice' + i] = 'Enter a choice of up to 300 characters.'
        else if (used.has(value)) errors['choice' + i] = 'Give each choice different text.'
        used.add(value)
      })
      if (
        !Array.isArray(correct) ||
        (!survey && !correct.length) ||
        (kind !== 'multiple' && correct.length > 1) ||
        new Set(correct).size !== correct.length ||
        correct.some(n => !Number.isInteger(n) || n < 1 || n > choices.length)
      )
        errors.correct = 'Mark the correct answer' + (kind === 'multiple' ? ' or answers.' : '.')
    }
  }
  if (kind === 'number') {
    if (survey) errors.kind = 'Choose another type for a survey.'
    if (!numeric(card.number_answer, 9999999999.9999, 10000))
      errors.number_answer = 'Enter the numeric answer with up to four decimal places.'
    if (!numeric(card.number_tolerance, 9999999999.9999, 10000) || Number(card.number_tolerance) < 0)
      errors.number_tolerance = 'Enter a tolerance of zero or more.'
  }
  for (const key of ['model_answer', 'explanation'])
    if (typeof card[key] !== 'string' || card[key].length > 2000) errors[key] = 'Use at most 2,000 characters.'
  return errors
}

// "1 point", "2 points", "1.5 points": totals keep up to two decimals, as the quiz banner always showed them.
export function pointsLabel(total) {
  const value = Number(Number(total).toFixed(2))
  return `${value} ${value === 1 ? 'point' : 'points'}`
}
