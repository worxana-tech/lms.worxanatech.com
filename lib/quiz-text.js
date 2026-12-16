// The browser and server share the exact same block boundaries and numbering.
export const stripNumber = text => text.replace(/^(?:(?:question|q)\s*)?\d{1,3}\s*[.):]\s*(?!\d)/i, '').trim()
export const splitQuizBlocks = text =>
  text
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .split(/\n[\t \u00a0]*\n+/)
    .map(block => block.trim())
    .filter(Boolean)

export function parseQuizText(value) {
  const blocks = splitQuizBlocks(value)
  const questions = []
  const errors = []
  if (!blocks.length) return { questions, errors: ['No questions found. Use the Word or PDF template to get started.'] }
  if (blocks.length > 100) return { questions, errors: ['A quiz can have up to 100 questions.'] }

  for (const [index, block] of blocks.entries()) {
    const number = index + 1
    const fail = message => errors.push(`Question ${number}: ${message}`)
    const lines = block.split(/\r?\n/).map(line => line.trim())
    const answer = lines.at(-1)?.match(/^ANSWER\s*:\s*(.*)$/i)
    if (!answer) {
      fail('add an ANSWER line at the end.')
      continue
    }
    const content = lines.slice(0, -1)
    const first = content.findIndex(line => /^[A-E][.)]\s*/i.test(line))
    const prompt = stripNumber(content.slice(0, first).join('\n').trim())
    if (first < 1 || !prompt || prompt.length > 1000) {
      fail('enter question text of up to 1,000 characters.')
      continue
    }
    const options = content.slice(first).map(line => line.match(/^([A-E])[.)]\s*(.+)$/i))
    if (
      options.length < 2 ||
      options.length > 5 ||
      options.some(
        (option, offset) => !option || option[1].toUpperCase() !== 'ABCDE'[offset] || option[2].trim().length > 300
      )
    ) {
      fail('add 2 to 5 choices in order from A, up to 300 characters each.')
      continue
    }
    const choices = options.map(option => option[2].trim())
    if (new Set(choices.map(choice => choice.toLowerCase())).size !== choices.length) {
      fail('choices must be different.')
      continue
    }
    const letters = answer[1].split(',').map(letter => letter.trim().toUpperCase())
    const correct_choices = letters.map(letter => (/^[A-E]$/.test(letter) ? 'ABCDE'.indexOf(letter) + 1 : 0))
    if (
      correct_choices.some(choice => choice < 1 || choice > choices.length) ||
      new Set(correct_choices).size !== correct_choices.length
    ) {
      fail('list distinct answer letters that match the choices.')
      continue
    }
    questions.push({ number, prompt, choices, correct_choices })
  }
  return { questions, errors }
}
