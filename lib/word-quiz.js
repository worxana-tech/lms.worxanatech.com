import { createHash } from 'node:crypto'
import { fromBuffer } from 'yauzl'
import { SaxesParser } from 'saxes'

import { parseQuizText } from './quiz-text.js'
export { parseQuizText } from './quiz-text.js'

const mb = 1024 * 1024
const maxFile = 20 * mb
const maxExpanded = 32 * mb
const maxXml = 4 * 1024 * 1024
const wordNamespaces = new Set([
  'http://schemas.openxmlformats.org/wordprocessingml/2006/main',
  'http://purl.oclc.org/ooxml/wordprocessingml/main',
])
const listTip = 'Word turned your choices into an automatic list. Select the choices, switch off Numbering, and type A. B. C. yourself.'

function readWordParts(bytes, includePictures) {
  return new Promise((resolve, reject) => {
    fromBuffer(bytes, { lazyEntries: true, validateEntrySizes: true }, (error, zip) => {
      if (error) return reject(error)
      const files = new Map()
      const expected = new Set(['[Content_Types].xml', 'word/document.xml', 'word/numbering.xml',
        'word/_rels/document.xml.rels', 'docProps/app.xml'])
      let total = 0
      if (zip.entryCount > 2000) {
        zip.close()
        return reject(new Error('Too many archive entries'))
      }
      zip.on('error', reject)
      zip.on('end', () => resolve(files))
      zip.on('entry', entry => {
        const media = includePictures && /^word\/media\/[^/\\]+\.(png|jpe?g|gif|webp)$/i.test(entry.fileName)
        if (!expected.has(entry.fileName) && !media) return zip.readEntry()
        const limit = media ? maxFile : maxXml
        if (files.has(entry.fileName) || entry.uncompressedSize > limit || entry.uncompressedSize + total > maxExpanded) {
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
            total += chunk.length
            if (length > limit || total > maxExpanded) stream.destroy(new Error('Word document part is too large'))
            else chunks.push(chunk)
          })
          stream.on('error', innerError => {
            zip.close()
            reject(innerError)
          })
          stream.on('end', () => {
            const buffer = Buffer.concat(chunks)
            files.set(entry.fileName, media ? buffer : buffer.toString('utf8'))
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

// Only resolve image relationships within this archive. No external requests or path traversal.
function pictureRelationships(xml) {
  const paths = new Map()
  if (!xml) return paths
  const parser = wordXmlParser()
  parser.on('opentag', tag => {
    if (tag.local !== 'Relationship') return
    const { Id, Target, Type, TargetMode } = tag.attributes
    if (TargetMode?.value === 'External' || !Type?.value.endsWith('/image') || !Id?.value) return
    const path = Target?.value?.replace(/^\/word\//, '')
    if (/^media\/[^/\\]+$/i.test(path)) paths.set(Id.value, 'word/' + path)
  })
  parser.write(xml).close()
  return paths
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
  const drawings = []
  let paragraphImages = []
  let pageBreaks = 0
  let renderedBreaks = 0
  let number = 0
  let inQuestion = false
  let answered = false
  const image = tag => wordNamespaces.has(tag.uri) && ['drawing','pict','object'].includes(tag.local)
    || (tag.local === 'oMath' && tag.uri.endsWith('/math'))
  parser.on('opentag', tag => {
    if (bodyDepth && !tableDepth && image(tag)) {
      if (!drawingDepth++) paragraphImages.push({ line: text.split('\n').length - 1 })
      return
    }
    if (drawingDepth && tag.local === 'blip' && tag.uri.endsWith('/main')) {
      paragraphImages.at(-1).id = Object.values(tag.attributes).find(a => a.local === 'embed' && a.uri.endsWith('/relationships'))?.value
    }
    if (!wordNamespaces.has(tag.uri)) return
    if (tag.local === 'body') { bodyDepth++; return }
    if (!bodyDepth) return
    if (tag.local === 'tbl') { tableDepth++; ignoredTables = true; return }
    if (tag.local === 'lastRenderedPageBreak') renderedBreaks++
    if (tag.local === 'pageBreakBefore' || (tag.local === 'br' && wordAttribute(tag, 'type') === 'page')) pageBreaks++
    if (tableDepth || drawingDepth) return
    if (tag.local === 'p' && paragraphDepth++ === 0) {
      text = ''
      paragraphImages = []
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
    if (!tableDepth && image(tag) && drawingDepth) { drawingDepth--; return }
    if (!wordNamespaces.has(tag.uri) || !bodyDepth) return
    if (tag.local === 'body') { bodyDepth--; return }
    if (tag.local === 'tbl') { tableDepth--; return }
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
      // A standalone drawing inside a block must not become a blank line.
      const lines = text.split('\n')
      for (const [index, line] of lines.entries()) {
        const images = paragraphImages.filter(pic => pic.line === index)
        if (!line.trim() && !images.length) inQuestion = false
        if (line.trim() && !inQuestion) { number++; inQuestion = true; answered = false }
        if (/^ANSWER\s*:/i.test(line.trim())) answered = true
        if (inQuestion && !answered) {
          for (const { id } of images) drawings.push({ number, id, choice: /^[A-E][.)]/i.test(line.trim()) })
        }
        if (line.trim() || !images.length) paragraphs.push(line)
      }
    }
  })
  parser.write(xml).close()
  return {
    text: paragraphs.join('\n'),
    unrecognizedList, drawings, pages: 1 + Math.max(pageBreaks, renderedBreaks),
    warnings: [
      ignoredTables && 'Tables were ignored. Put questions in ordinary Word paragraphs.',
    ].filter(Boolean),
  }
}

export async function readQuizDocument(file, { includePictures = false } = {}) {
  if (!(file instanceof File) || !file.name || /\.doc$/i.test(file.name)) {
    return { errors: ['Open it in Word and Save As .docx.'] }
  }
  if (!/\.docx$/i.test(file.name) || file.name.length > 200) return { errors: ['Choose a .docx Word document.'] }
  if (!file.size || file.size > maxFile) return { errors: ['Choose a Word document up to 20 MB.'] }
  if (!includePictures && file.size > 2 * mb) return { errors: ['Choose a Word document up to 2 MB.'] }
  try {
    const bytes = Buffer.from(await file.arrayBuffer())
    const parts = await readWordParts(bytes, includePictures)
    const xml = parts.get('word/document.xml')
    if (!xml || !parts.get('[Content_Types].xml')?.includes('application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml')) {
      return { errors: ['Save the file as a standard .docx Word document.'] }
    }
    const { text, warnings, unrecognizedList, drawings, pages } = readParagraphs(xml, readNumbering(parts.get('word/numbering.xml')))
    const count = Number(parts.get('docProps/app.xml')?.match(/<(?:\w+:)?Pages>\s*(\d+)/)?.[1] || 0)
    if (Math.max(count, pages) > 60) return { errors: ['Choose a document of at most 60 pages.'] }
    const result = parseQuizText(text)
    if (includePictures) {
      const relationships = pictureRelationships(parts.get('word/_rels/document.xml.rels'))
      const pictures = {}
      for (const { number, id, choice } of drawings) {
        const file = parts.get(relationships.get(id))
        if (choice) warnings.push('Question ' + number + ": pictures in answer choices aren't supported yet.")
        else if (!Buffer.isBuffer(file)) warnings.push('Question ' + number + ": this drawing can't be imported. In Word, copy it and use Paste Special → Picture (PNG).")
        else if (pictures[number]) warnings.push('Question ' + number + ': only the first picture was kept.')
        else pictures[number] = file
      }
      result.pictures = pictures
      result.text = text
    } else if (drawings.length) warnings.push('Images and embedded objects were ignored.')
    if (result.errors.length && unrecognizedList) result.errors.unshift(listTip)
    return { ...result, warnings, name: file.name, digest: createHash('sha256').update(bytes).digest('hex') }
  } catch {
    return { errors: ['The Word document could not be read. Try saving it again as .docx.'] }
  }
}
