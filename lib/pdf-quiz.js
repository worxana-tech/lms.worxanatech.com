import { parseQuizText, stripNumber } from './quiz-text.js'

export const scannedMessage =
  "This PDF is a scanned image, so its text can't be read. Export the original document as PDF, or import the Word file."
const choice = /^[A-E][.)]\s*/i
const answer = /^ANSWER\s*:/i
const mb = 1024 * 1024

function linesOnPage(items, viewport) {
  const fragments = items
    .filter(item => item.str?.trim())
    .map(item => {
      const [x, y] = viewport.convertToViewportPoint(item.transform[4], item.transform[5])
      return { x, y, right: x + item.width, height: item.height || 12, text: item.str }
    })
    .sort((a, b) => a.y - b.y)
  if (!fragments.length) throw new Error(scannedMessage)
  const rows = []
  for (const fragment of fragments) {
    if (!rows.length || Math.abs(rows.at(-1)[0].y - fragment.y) > 2.5) rows.push([])
    rows.at(-1).push(fragment)
  }
  let gaps = 0
  for (const row of rows) {
    row.sort((a, b) => a.x - b.x)
    if (row.some((item, i) => i > 0 && item.x > viewport.width * 0.45 && item.x - row[i - 1].right > 40)) gaps++
  }
  const columns = gaps >= 2
  const lines = []
  for (const row of rows) {
    let line
    for (const part of row) {
      if (!line || (columns && part.x - line.right > 40 && part.x > viewport.width * 0.45)) {
        line = { ...part, column: columns && part.x > viewport.width * 0.45 ? 1 : 0 }
        lines.push(line)
      } else {
        line.text += (part.x - line.right > Math.max(1.2, part.height * 0.15) ? ' ' : '') + part.text
        line.right = part.right
      }
    }
  }
  for (const line of lines) {
    line.text = line.text.trim()
    if (line.y < viewport.height * 0.1 || line.y > viewport.height * 0.9)
      line.marginKey = Math.round(line.y / 5) + '/' + line.text.replace(/\d+/g, '#')
  }
  return { lines, columns }
}

// Measure baseline spacing separately in each column. The lower median ignores
// large gaps from pictures and blank paragraphs, even on short papers.
function markParagraphs(lines) {
  for (const column of [0, 1]) {
    const rows = lines.filter(line => line.column === column).sort((a, b) => a.y - b.y)
    if (rows.length < 2) continue
    const gaps = rows.slice(1).map((row, i) => row.y - rows[i].y).sort((a, b) => a - b)
    const spacing = gaps.length === 1 ? rows[1].height * 1.4 : gaps[Math.floor((gaps.length - 1) / 2)]
    for (let i = 1; i < rows.length; i++) {
      const row = rows[i]
      // A diagram above the options can leave a large gap within one question.
      if (choice.test(row.text) || answer.test(row.text)) continue
      row.newParagraph = row.y - rows[i - 1].y > Math.max(spacing * 1.6, row.height * 1.8)
    }
  }
}

// PDF image operators paint a unit square in the current transformation matrix.
// Path bounds also cover diagrams drawn with lines rather than embedded images.
function graphicBounds(ops, viewport, OPS) {
  const stack = []
  const boxes = []
  let matrix = new DOMMatrix(viewport.transform)
  function add(bounds, vector) {
    const [x0, y0, x1, y1] = bounds
    const points = [
      [x0, y0],
      [x1, y1],
      [x0, y1],
      [x1, y0],
    ].map(([x, y]) => matrix.transformPoint({ x, y }))
    const xs = points.map(p => p.x),
      ys = points.map(p => p.y)
    const box = { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys), vector }
    if (
      box.right < 0 ||
      box.left > viewport.width ||
      box.bottom < 0 ||
      box.top > viewport.height ||
      box.right - box.left > viewport.width * 0.96 ||
      box.bottom - box.top > viewport.height * 0.96
    )
      return
    if (vector) {
      const group = boxes.find(
        b =>
          b.vector &&
          b.right + 6 >= box.left &&
          b.left - 6 <= box.right &&
          b.top - 6 <= box.bottom &&
          b.bottom + 6 >= box.top
      )
      if (group) {
        group.left = Math.min(group.left, box.left)
        group.right = Math.max(group.right, box.right)
        group.top = Math.min(group.top, box.top)
        group.bottom = Math.max(group.bottom, box.bottom)
        return
      }
    }
    if (boxes.length < 1000) boxes.push(box)
  }
  for (let i = 0; i < ops.fnArray.length; i++) {
    const op = ops.fnArray[i],
      args = ops.argsArray[i]
    if (op === OPS.save || op === OPS.paintFormXObjectBegin) {
      stack.push(matrix)
      if (op === OPS.paintFormXObjectBegin && args[0]) matrix = matrix.multiply(new DOMMatrix(args[0]))
    } else if (op === OPS.restore || op === OPS.paintFormXObjectEnd) matrix = stack.pop() || matrix
    else if (op === OPS.transform) matrix = matrix.multiply(new DOMMatrix(args))
    else if ([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject].includes(op))
      add([0, 0, 1, 1], false)
    else if (op === OPS.constructPath && args[0] !== OPS.endPath && args[2]?.length === 4) add(args[2], true)
  }
  return boxes.filter(b => b.right - b.left >= 8 && b.bottom - b.top >= 8)
}

async function crop(page, boxes, pictures) {
  if (!boxes.length) return
  const unit = page.getViewport({ scale: 1 })
  const scale = Math.min(3, 4096 / Math.max(unit.width, unit.height))
  const viewport = page.getViewport({ scale })
  const canvas = document.createElement('canvas')
  canvas.width = Math.ceil(viewport.width)
  canvas.height = Math.ceil(viewport.height)
  try {
    await page.render({ canvas, viewport }).promise
    for (const { number, left, right, top, bottom } of boxes) {
      const area = document.createElement('canvas')
      const w = (right - left + 2) * scale,
        h = (bottom - top + 2) * scale
      let factor = Math.min(1, 1600 / w)
      let png
      do {
        area.width = Math.max(1, Math.round(w * factor))
        area.height = Math.max(1, Math.round(h * factor))
        area
          .getContext('2d')
          .drawImage(canvas, (left - 1) * scale, (top - 1) * scale, w, h, 0, 0, area.width, area.height)
        png = await new Promise(resolve => area.toBlob(resolve, 'image/png'))
        if (!png) throw new Error('A picture could not be read. Try a smaller file.')
        factor *= 0.7
      } while (png.size > 2 * mb)
      pictures[number] = png
      area.width = area.height = 0
    }
  } finally {
    canvas.width = canvas.height = 0
  }
}

export async function readQuizPdf(file, pdfjs) {
  if (!file.size || file.size > 20 * mb) throw new Error('Choose a PDF up to 20 MB.')
  const task = pdfjs.getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    isEvalSupported: false,
    maxImageSize: 25000000,
    useSystemFonts: true,
  })
  try {
    const doc = await task.promise
    if (doc.numPages > 60) throw new Error('Choose a document of at most 60 pages.')
    const pages = [],
      warnings = [],
      pictures = {},
      blocks = [],
      margins = new Map()
    let chars = 0
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n)
      const viewport = page.getViewport({ scale: 1 })
      const { items } = await page.getTextContent()
      chars += items.reduce((sum, item) => sum + (item.str?.length || 0), 0)
      if (chars > 400000) throw new Error('Reduce the document to 100 questions or fewer.')
      const { lines, columns } = linesOnPage(items, viewport)
      if (columns) warnings.push('Page ' + n + ' appears to have two columns. Check the question order.')
      for (const key of new Set(lines.map(line => line.marginKey).filter(Boolean)))
        margins.set(key, (margins.get(key) || 0) + 1)
      pages.push({ page, viewport, lines, columns })
    }
    let block = null
    for (const { page, viewport, lines, columns } of pages) {
      const body = lines.filter(line => {
        if (!line.marginKey) return true
        if (/^(?:page\s*)?\d+(?:\s*(?:of|\/)\s*\d+)?$/i.test(line.text)) return false
        if (
          /^(Worxana quiz import template|Leave a blank line between questions|Type A\), B\) and C\))/i.test(line.text)
        )
          return false
        return (
          doc.numPages < 2 ||
          margins.get(line.marginKey) <= doc.numPages / 2 ||
          choice.test(line.text) ||
          answer.test(line.text)
        )
      })
      if (!body.length) throw new Error(scannedMessage)
      markParagraphs(body)
      const boxes = graphicBounds(await page.getOperatorList(), viewport, pdfjs.OPS)
      const events = [
        ...body,
        ...boxes.map(b => ({
          ...b,
          column: columns && b.left > viewport.width * 0.45 ? 1 : 0,
          y: (b.top + b.bottom) / 2,
        })),
      ]
      events.sort((a, b) => a.column - b.column || a.y - b.y || (a.x ?? a.left) - (b.x ?? b.left))
      const selected = []
      for (const event of events) {
        if (event.text) {
          if (!block || event.newParagraph || (block.some(t => choice.test(t)) && stripNumber(event.text) !== event.text)) {
            block = []
            blocks.push(block)
            if (blocks.length > 100) throw new Error('A quiz can have up to 100 questions.')
          }
          block.push(event.text)
          if (answer.test(event.text)) block = null
        } else if (block) {
          const number = blocks.length
          if (
            body.some(
              l =>
                choice.test(l.text) && l.column === event.column && l.y >= event.top && l.y - l.height <= event.bottom
            )
          ) {
            warnings.push('Question ' + number + ": pictures in answer choices aren't supported yet.")
          } else if (pictures[number] || selected.some(b => b.number === number)) {
            warnings.push('Question ' + number + ': only the first picture was kept.')
          } else selected.push({ ...event, number })
        }
      }
      await crop(page, selected, pictures)
      page.cleanup()
    }
    const text = blocks.map(lines => lines.join('\n')).join('\n\n')
    return { ...parseQuizText(text), text, pictures, warnings }
  } finally {
    await task.destroy()
  }
}
