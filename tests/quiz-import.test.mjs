import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import sharp from 'sharp'
import { readQuizDocument, parseQuizText } from '../lib/word-quiz.js'
import { normalizeQuizPicture } from '../lib/quiz-picture.js'
import { scannedMessage } from '../lib/pdf-quiz.js'

const folder = new URL('./fixtures/quiz-import/', import.meta.url)
const docx = bytes => readQuizDocument(new File([bytes], 'questions.docx'), { includePictures: true })
const prompts = [
  'Which shape is shown?',
  'What colour is the rectangle?',
  'How many sides does a rectangle have?',
  'Which option shows a triangle?',
  'Which shape appears first?',
  'Select the two round objects.',
]
const answers = [[1], [2], [1], [2], [2], [1, 3]]
const choiceWarning = "Question 4: pictures in answer choices aren't supported yet."
const extraWarning = 'Question 5: only the first picture was kept.'

test('Word pictures attach by relationship and the parser preserves question numbers in diagnostics', async () => {
  const preview = await docx(await readFile(new URL('pictures.docx', folder)))
  assert.deepEqual(preview.errors, [])
  assert.deepEqual(
    preview.questions.map(q => q.prompt),
    prompts
  )
  assert.deepEqual(
    preview.questions.map(q => q.correct_choices),
    answers
  )
  assert.deepEqual(preview.warnings, [
    "Question 3: this drawing can't be imported. In Word, copy it and use Paste Special → Picture (PNG).",
    choiceWarning,
    extraWarning,
  ])
  assert.deepEqual(Object.keys(preview.pictures), ['1', '2', '5'])
  assert.deepEqual(preview.pictures[1], preview.pictures[5])
  assert.equal((await sharp(preview.pictures[1]).metadata()).format, 'png')
  assert.equal((await sharp(preview.pictures[2]).metadata()).format, 'jpeg')
  assert.match((await docx(Buffer.alloc(20971521))).errors[0], /20 MB/)
  assert.equal(parseQuizText('2.5 hours?\r\nA. Yes\r\nB. No\r\nANSWER: B').questions[0].prompt, '2.5 hours?')
  assert.deepEqual(parseQuizText(Array(101).fill('Q1. Q?\nA. a\nB. b\nANSWER: A').join('\n\n')).errors, [
    'A quiz can have up to 100 questions.',
  ])
})

test('re-encoded quiz pictures are bounded and metadata-free, and PDF crops must actually be PNG', async () => {
  for (const fmt of ['jpeg', 'png', 'gif', 'webp']) {
    const bytes = await sharp({ create: { width: 1800, height: 120, channels: 3, background: '#123456' } })
      .withMetadata()
      .toFormat(fmt)
      .toBuffer()
    const output = await normalizeQuizPicture(bytes)
    const info = await sharp(output).metadata()
    assert.ok(output.length < 2097152)
    assert.equal(info.width, 1600)
    assert.equal(info.exif, undefined)
    if (fmt !== 'png') await assert.rejects(normalizeQuizPicture(bytes, { pdf: true }))
  }
  await assert.rejects(normalizeQuizPicture(Buffer.from('not a picture')))
})

test('local PDF worker reads text, vector and bitmap positions without uploading the PDF', async () => {
  const browser = await chromium.launch({ channel: process.env.WORXANA_AUDIT_BROWSER || undefined })
  try {
    const page = await browser.newPage()
    const requests = []
    await page.context().route('**/*', async route => {
      const req = route.request()
      const path = new URL(req.url()).pathname
      requests.push(req.method() + ' ' + path)
      if (path === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Test</title>' })
      if (!['/pdf.mjs', '/pdf.worker.mjs', '/pdf-quiz.js', '/quiz-text.js'].includes(path)) return route.abort()
      return route.fulfill({
        contentType: 'text/javascript',
        path: (path.endsWith('.mjs') ? 'node_modules/pdfjs-dist/build' : 'lib') + path,
      })
    })
    await page.goto('http://127.0.0.1:8447/')
    const parse = async file =>
      page.evaluate(
        async data => {
          const pdfjs = await import('/pdf.mjs')
          pdfjs.GlobalWorkerOptions.workerSrc = '/pdf.worker.mjs'
          const { readQuizPdf } = await import('/pdf-quiz.js')
          const blob = new Blob([Uint8Array.fromBase64(data)])
          try {
            const { text, questions, errors, pictures, warnings } = await readQuizPdf(blob, pdfjs)
            const crops = {}
            for (const [number, picture] of Object.entries(pictures)) {
              const bitmap = await createImageBitmap(picture)
              const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
              const ctx = canvas.getContext('2d')
              ctx.drawImage(bitmap, 0, 0)
              crops[number] = [...ctx.getImageData(bitmap.width / 2, bitmap.height / 2, 1, 1).data]
            }
            return { text, questions, errors, warnings, crops }
          } catch (error) {
            return { error: error.message }
          }
        },
        (await readFile(new URL(file + '.pdf', folder))).toString('base64')
      )
    const word = await docx(await readFile(new URL('heading.docx', folder)))
    const pdf = await parse('heading')
    assert.equal(pdf.text, word.text)
    assert.deepEqual(pdf.warnings, word.warnings)
    assert.deepEqual(pdf.errors, word.errors)
    assert.deepEqual(pdf.errors, ['Question 1: add an ANSWER line at the end.'])
    assert.deepEqual(pdf.questions, word.questions)
    assert.equal(pdf.questions[0].prompt, 'Which table stores incident records?')

    const parsed = await parse('pictures')
    assert.deepEqual(parsed.errors, [])
    assert.deepEqual(
      parsed.questions.map(q => q.prompt),
      prompts
    )
    assert.deepEqual(
      parsed.questions.map(q => q.correct_choices),
      answers
    )
    assert.deepEqual(parsed.warnings, [choiceWarning, extraWarning])
    assert.deepEqual(Object.keys(parsed.crops), ['1', '2', '3', '5'])
    assert.ok(parsed.crops[1][2] > parsed.crops[1][0])
    assert.ok(parsed.crops[2][0] > parsed.crops[2][2])
    assert.ok(parsed.crops[5][2] > parsed.crops[5][0])
    const columns = await parse('two-column')
    assert.match(columns.warnings[0], /two columns/)
    assert.deepEqual(
      columns.questions.map(q => q.correct_choices),
      [[1], [2]]
    )
    assert.equal((await parse('scanned')).error, scannedMessage)
    assert(requests.includes('GET /pdf.worker.mjs'))
    assert(requests.every(x => x.startsWith('GET ')))
  } finally {
    await browser.close()
  }
})
