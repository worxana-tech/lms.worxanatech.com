import { createHash } from 'node:crypto'
import { fromBuffer } from 'yauzl'
import { SaxesParser } from 'saxes'

const maxFile = 2 * 1024 * 1024
const maxXml = 4 * 1024 * 1024
const wordNamespaces = new Set([
  'http://schemas.openxmlformats.org/wordprocessingml/2006/main',
  'http://purl.oclc.org/ooxml/wordprocessingml/main',
])
const listTip = 'Word turned your choices into an automatic list. Select the choices, switch off Numbering, and type A. B. C. yourself.'

function readWordParts(bytes) {
  return new Promise((resolve, reject) => {
    fromBuffer(bytes, { lazyEntries: true, validateEntrySizes: true }, (error, zip) => {
      if (error) return reject(error)
      const files = new Map()
      const expected = new Set(['[Content_Types].xml', 'word/document.xml', 'word/numbering.xml'])
      if (zip.entryCount > 2000) {
        zip.close()
        return reject(new Error('Too many archive entries'))
      }
      zip.on('error', reject)
      zip.on('end', () => resolve(files))
      zip.on('entry', entry => {
        if (!expected.has(entry.fileName)) return zip.readEntry()
        if (files.has(entry.fileName) || entry.uncompressedSize > maxXml) {
          zip.close()
          return reject(new Error('Invalid Word document part'))
        }
        zip.openReadStream(entry, (streamError, stream) => {
          if (streamError) {
            zip.close()
            return reject(streamError)
          }
          const chunks = []
          let length = 0
          stream.on('data', chunk => {
            length += chunk.length
            if (length > maxXml) stream.destroy(new Error('Word document part is too large'))
            else chunks.push(chunk)
          })
          stream.on('error', innerError => {
            zip.close()
            reject(innerError)
          })
          stream.on('end', () => {
            files.set(entry.fileName, Buffer.concat(chunks).toString('utf8'))
            zip.readEntry()
          })
        })
      })
      zip.readEntry()
    })
  })
}

function wordAttribute(tag, name) {
  return Object.values(tag.attributes).find(attribute => attribute.local === name && wordNamespaces.has(attribute.uri))?.value
}

function wordXmlParser() {
  const parser = new SaxesParser({ xmlns: true })
  parser.on('doctype', () => { throw new Error('Unexpected Word document declaration') })
  return parser
}

function readNumbering(xml) {
  const definitions = new Map()
  const lists = new Map()
  if (!xml) return { definitions, lists }
  const parser = wordXmlParser()
  let definition, list, override, level
  parser.on('opentag', tag => {
    if (!wordNamespaces.has(tag.uri)) return
    const value = wordAttribute(tag, 'val')
    switch (tag.local) {
      case 'abstractNum':
        definition = new Map()
        definitions.set(wordAttribute(tag, 'abstractNumId'), definition)
        break
      case 'num':
        list = { overrides: new Map() }
        lists.set(wordAttribute(tag, 'numId'), list)
        break
      case 'abstractNumId':
        if (list) list.definition = value
        break
      case 'lvlOverride':
        if (list) {
          override = {}
          list.overrides.set(wordAttribute(tag, 'ilvl'), override)
        }
        break
      case 'lvl':
        level = override ?? {}
        definition?.set(wordAttribute(tag, 'ilvl'), level)
        break
      case 'startOverride':
        if (override) override.startOverride = Number(value)
        break
      case 'start':
        if (level) level.start = Number(value)
        break
      case 'numFmt':
        if (level) level.format = value
        break
    }
  })
  parser.on('closetag', tag => {
    if (!wordNamespaces.has(tag.uri)) return
    if (tag.local === 'abstractNum') definition = null
    if (tag.local === 'num') list = null
    if (tag.local === 'lvlOverride') override = null
    if (tag.local === 'lvl') level = null
  })
  parser.write(xml).close()
  return { definitions, lists }
}

function readParagraphs(xml, numbering) {
  const parser = wordXmlParser()
  const paragraphs = []
  const counters = new Map()
  let bodyDepth = 0
  let tableDepth = 0
  let drawingDepth = 0
  let paragraphDepth = 0
  let textDepth = 0
  let text = ''
  let numberProperties = false
  let listId, levelId
  let unrecognizedList = false
  let ignoredTables = false
  let ignoredImages = false
  const image = tag => ['drawing', 'pict', 'object'].includes(tag.local)
  parser.on('opentag', tag => {
    if (!wordNamespaces.has(tag.uri)) return
    if (tag.local === 'body') { bodyDepth++; return }
    if (!bodyDepth) return
    if (tag.local === 'tbl') { tableDepth++; ignoredTables = true; return }
    if (image(tag)) { drawingDepth++; ignoredImages = true; return }
    if (tableDepth || drawingDepth) return
    if (tag.local === 'p' && paragraphDepth++ === 0) {
      text = ''
      listId = null
      levelId = '0'
    }
    if (paragraphDepth && tag.local === 'numPr') numberProperties = true
    if (numberProperties && tag.local === 'numId') listId = wordAttribute(tag, 'val')
    if (numberProperties && tag.local === 'ilvl') levelId = wordAttribute(tag, 'val') ?? '0'
    if (tag.local === 't') textDepth++
    if (paragraphDepth && ['br', 'cr'].includes(tag.local)) text += '\n'
    if (paragraphDepth && tag.local === 'tab') text += ' '
  })
  parser.on('text', data => {
    if (paragraphDepth && textDepth && !tableDepth && !drawingDepth) text += data
  })
  parser.on('closetag', tag => {
    if (!wordNamespaces.has(tag.uri) || !bodyDepth) return
    if (tag.local === 'body') { bodyDepth--; return }
    if (tag.local === 'tbl') { tableDepth--; return }
    if (image(tag)) { drawingDepth--; return }
    if (tableDepth || drawingDepth) return
    if (tag.local === 't') textDepth--
    if (tag.local === 'numPr') numberProperties = false
    if (tag.local === 'p' && --paragraphDepth === 0) {
      if (/^ANSWER\s*:/i.test(text.trim())) counters.clear()
      else if (listId && listId !== '0' && text.trim()) {
        const list = numbering.lists.get(listId)
        const level = numbering.definitions.get(list?.definition)?.get(levelId)
        const override = list?.overrides.get(levelId)
        const format = override?.format ?? level?.format
        const counter = `${listId}/${levelId}`
        const index = counters.get(counter) ?? override?.startOverride ?? override?.start ?? level?.start ?? 1
        if ((format === 'upperLetter' || format === 'lowerLetter') && Number.isInteger(index) && index >= 1 && index <= 26) {
          counters.set(counter, index + 1)
          const start = format === 'upperLetter' ? 64 : 96
          text = `${String.fromCharCode(start + index)}. ${text}`
        } else unrecognizedList = true
      }
      paragraphs.push(text)
    }
  })
  parser.write(xml).close()
  return {
    text: paragraphs.join('\n'),
    unrecognizedList,
    warnings: [
      ignoredTables && 'Tables were ignored. Put questions in ordinary Word paragraphs.',
      ignoredImages && 'Images and embedded objects were ignored.',
    ].filter(Boolean),
  }
}

export function parseQuizText(value) {
  const blocks = value.replace(/^\uFEFF/, '').split(/\n[\t \u00a0]*\n+/).map(block => block.trim()).filter(Boolean)
  const questions = []
  const errors = []
  if (!blocks.length) return { questions, errors: ['No questions found. Use the Word template to get started.'] }
  if (blocks.length > 100) return { questions, errors: ['A quiz can have up to 100 questions.'] }

  for (const [index, block] of blocks.entries()) {
    const number = index + 1
    const fail = message => errors.push(`Question ${number}: ${message}`)
    const lines = block.split(/\r?\n/).map(line => line.trim())
    const answer = lines.at(-1)?.match(/^ANSWER\s*:\s*(.*)$/i)
    if (!answer) { fail('add an ANSWER line at the end.'); continue }
    const content = lines.slice(0, -1)
    const first = content.findIndex(line => /^[A-E][.)]\s*/i.test(line))
    const prompt = content.slice(0, first).join('\n').trim()
    if (first < 1 || !prompt || prompt.length > 1000) { fail('enter question text of up to 1,000 characters.'); continue }
    const options = content.slice(first).map(line => line.match(/^([A-E])[.)]\s*(.+)$/i))
    if (options.length < 2 || options.length > 5 || options.some((option, offset) =>
      !option || option[1].toUpperCase() !== 'ABCDE'[offset] || option[2].trim().length > 300)) {
      fail('add 2 to 5 choices in order from A, up to 300 characters each.')
      continue
    }
    const choices = options.map(option => option[2].trim())
    if (new Set(choices.map(choice => choice.toLowerCase())).size !== choices.length) { fail('choices must be different.'); continue }
    const letters = answer[1].split(',').map(letter => letter.trim().toUpperCase())
    const correct_choices = letters.map(letter => /^[A-E]$/.test(letter) ? 'ABCDE'.indexOf(letter) + 1 : 0)
    if (correct_choices.some(choice => choice < 1 || choice > choices.length) || new Set(correct_choices).size !== correct_choices.length) {
      fail('list distinct answer letters that match the choices.')
      continue
    }
    questions.push({ number, prompt, choices, correct_choices })
  }
  return { questions, errors }
}

export async function readQuizDocument(file) {
  if (!(file instanceof File) || !file.name || /\.doc$/i.test(file.name)) {
    return { errors: ['Open it in Word and Save As .docx.'] }
  }
  if (!/\.docx$/i.test(file.name) || file.name.length > 200) return { errors: ['Choose a .docx Word document.'] }
  if (!file.size || file.size > maxFile) return { errors: ['Choose a Word document up to 2 MB.'] }
  try {
    const bytes = Buffer.from(await file.arrayBuffer())
    const parts = await readWordParts(bytes)
    const xml = parts.get('word/document.xml')
    if (!xml || !parts.get('[Content_Types].xml')?.includes('application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml')) {
      return { errors: ['Save the file as a standard .docx Word document.'] }
    }
    const { text, warnings, unrecognizedList } = readParagraphs(xml, readNumbering(parts.get('word/numbering.xml')))
    const result = parseQuizText(text)
    if (result.errors.length && unrecognizedList) result.errors.unshift(listTip)
    return { ...result, warnings, name: file.name, digest: createHash('sha256').update(bytes).digest('hex') }
  } catch {
    return { errors: ['The Word document could not be read. Try saving it again as .docx.'] }
  }
}
