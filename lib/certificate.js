import { defaults } from './platform-fields.js'
import { drawLogo } from './pdf-brand.js'
import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib'
import qrcode from 'qrcode-generator'
import { invoiceIssuer } from './invoice.js'
import { pdfSafe, printableName } from './pdf-text.js'

// The built-in PDF fonts only draw Latin text, so callers check printableName() first and
// offer the browser's print view for a name in another script.
export { printableName }

export function certificateFileName(courseTitle, prefix = defaults.short_name) {
  const slug = pdfSafe(courseTitle).normalize('NFKD').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60)
  return `${prefix}-Certificate${slug ? `-${slug}` : ''}.pdf`
}

const ink = rgb(0.043, 0.075, 0.141), muted = rgb(0.337, 0.384, 0.486), faint = rgb(0.58, 0.62, 0.7)
const indigo = rgb(0.31, 0.275, 0.898), violet = rgb(0.545, 0.361, 0.965), teal = rgb(0.078, 0.722, 0.651)
const paper = rgb(0.992, 0.992, 1), white = rgb(1, 1, 1)

export async function buildCertificatePdf({ certificate, verifyUrl, issuer = invoiceIssuer(), now = new Date() }) {
  const name = printableName(certificate.learner_name)
  if (!name || !printableName(certificate.course_title)) throw new Error('The holder name or course title cannot be drawn with the PDF fonts')
  const doc = await PDFDocument.create()
  doc.setTitle(`Certificate of completion: ${pdfSafe(certificate.course_title)}`)
  doc.setAuthor(issuer.name); doc.setSubject(`Awarded to ${name}`); doc.setCreator(issuer.brand)
  doc.setProducer(issuer.brand); doc.setCreationDate(now); doc.setKeywords(['certificate', certificate.id])
  const W = 841.89, H = 595.28, CX = W / 2
  const page = doc.addPage([W, H])
  const font = {
    sans: await doc.embedFont(StandardFonts.Helvetica),
    bold: await doc.embedFont(StandardFonts.HelveticaBold),
    italic: await doc.embedFont(StandardFonts.TimesRomanItalic),
    script: await doc.embedFont(StandardFonts.TimesRomanBoldItalic),
  }
  const width = (value, size, f) => f.widthOfTextAtSize(pdfSafe(value), size)
  const text = (value, x, y, { size = 11, f = font.sans, color = ink, align = 'left', opacity = 1 } = {}) => {
    const safe = pdfSafe(value), w = f.widthOfTextAtSize(safe, size)
    page.drawText(safe, { x: align === 'center' ? x - w / 2 : align === 'right' ? x - w : x, y, size, font: f, color, opacity })
  }
  // Letter-spaced capitals, centred.
  const spaced = (value, x, y, size, f, tracking, color) => {
    const chars = pdfSafe(value).split('')
    const total = chars.reduce((sum, ch) => sum + f.widthOfTextAtSize(ch, size), 0) + tracking * (chars.length - 1)
    let cx = x - total / 2
    for (const ch of chars) { page.drawText(ch, { x: cx, y, size, font: f, color }); cx += f.widthOfTextAtSize(ch, size) + tracking }
  }
  const wrap = (value, max, size, f) => {
    const lines = []; let line = ''
    for (const word of pdfSafe(value).split(' ')) {
      const next = line ? `${line} ${word}` : word
      if (f.widthOfTextAtSize(next, size) > max && line) { lines.push(line); line = word } else line = next
    }
    return line ? [...lines, line] : lines
  }
  // Paper and frame.
  page.drawRectangle({ x: 0, y: 0, width: W, height: H, color: paper })
  page.drawRectangle({ x: 18, y: 18, width: W - 36, height: H - 36, borderColor: indigo, borderWidth: 1.4, opacity: 0 })
  page.drawRectangle({ x: 25, y: 25, width: W - 50, height: H - 50, borderColor: faint, borderWidth: 0.5, borderOpacity: 0.7, opacity: 0 })
  for (const [x, y, r] of [[25, 25, 0], [W - 25, 25, 90], [W - 25, H - 25, 180], [25, H - 25, 270]]) {
    page.drawSvgPath('M 0 -26 L 0 0 L 26 0', { x, y, rotate: degrees(r), borderColor: indigo, borderWidth: 2.4 })
  }
  // Accent rule across the top: indigo into violet into teal.
  const steps = 60, ruleX = 120, ruleW = W - 240
  for (let i = 0; i < steps; i++) {
    const t = i / (steps - 1), a = t < 0.5 ? t * 2 : (t - 0.5) * 2
    const [c1, c2] = t < 0.5 ? [indigo, violet] : [violet, teal]
    const mix = (k) => c1[k] + (c2[k] - c1[k]) * a
    page.drawRectangle({ x: ruleX + i * ruleW / steps, y: H - 25 - 3, width: ruleW / steps + 0.4, height: 3,
      color: rgb(mix('red'), mix('green'), mix('blue')) })
  }

  // Brand, top left.
  if (!await drawLogo(doc, page, issuer.logo, 62, H - 98, 38)) {
    page.drawRectangle({ x: 62, y: H - 98, width: 38, height: 38, color: indigo })
    page.drawRectangle({ x: 62, y: H - 79, width: 38, height: 19, color: white, opacity: 0.14 })
    text('W', 81, H - 87, { size: 21, f: font.bold, color: white, align: 'center' })
  }
  text(issuer.name, 112, H - 76, { size: 13.5, f: font.bold })
  text(`${issuer.brand} · ServiceNow training`, 112, H - 92, { size: 9, color: muted })

  // QR to the public verification page, top right.
  const qr = qrcode(0, 'M'); qr.addData(verifyUrl); qr.make()
  const n = qr.getModuleCount(), qs = 66, cell = qs / n, qx = W - 62 - qs, qy = H - 62 - qs - 8
  page.drawRectangle({ x: qx - 6, y: qy - 6, width: qs + 12, height: qs + 12, color: white, borderColor: rgb(0.886, 0.902, 0.937), borderWidth: 0.8 })
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (!qr.isDark(r, c)) continue
      let run = 1; while (c + run < n && qr.isDark(r, c + run)) run++
      page.drawRectangle({ x: qx + c * cell, y: qy + qs - (r + 1) * cell, width: run * cell + 0.05, height: cell + 0.05, color: ink })
      c += run - 1
    }
  }
  text('Scan to verify', qx + qs / 2, qy - 19, { size: 7.5, f: font.bold, color: muted, align: 'center' })

  // Body.
  spaced('CERTIFICATE OF COMPLETION', CX, 440, 12.5, font.bold, 4.2, indigo)
  text('This is to certify that', CX, 404, { size: 16, f: font.italic, color: muted, align: 'center' })
  let size = 50
  while (size > 26 && width(name, size, font.script) > 600) size -= 1
  const nameLines = width(name, size, font.script) > 600 ? wrap(name, 600, size, font.script) : [name]
  if (nameLines.length > 2 || nameLines.some(line => width(line, size, font.script) > 600)) throw new Error('CERTIFICATE_NAME_TOO_LONG')
  let y = nameLines.length > 1 ? 362 : 346
  for (const line of nameLines) { text(line, CX, y, { size, f: font.script, align: 'center' }); y -= size * 1.05 }
  const lineW = Math.min(520, Math.max(...nameLines.map(line => width(line, size, font.script))) + 70)
  y += size * 1.05 - 16
  page.drawLine({ start: { x: CX - lineW / 2, y }, end: { x: CX - 6, y }, thickness: 0.9, color: indigo, opacity: 0.55 })
  page.drawLine({ start: { x: CX + 6, y }, end: { x: CX + lineW / 2, y }, thickness: 0.9, color: teal, opacity: 0.6 })
  page.drawSvgPath('M 0 4 L 4 0 L 0 -4 L -4 0 Z', { x: CX, y, color: violet })
  y -= 28
  text('has successfully completed the course', CX, y, { size: 12, color: muted, align: 'center' })
  y -= 32
  let titleSize = 23
  let titleLines = wrap(certificate.course_title, 620, titleSize, font.bold)
  while (titleSize > 12 && (titleLines.length > 3 || titleLines.some(line => width(line, titleSize, font.bold) > 620))) {
    titleSize -= 1
    titleLines = wrap(certificate.course_title, 620, titleSize, font.bold)
  }
  if (titleLines.length > 3 || titleLines.some(line => width(line, titleSize, font.bold) > 620)) throw new Error('CERTIFICATE_TITLE_TOO_LONG')
  for (const line of titleLines) { text(line, CX, y, { size: titleSize, f: font.bold, align: 'center' }); y -= titleSize + 5 }
  if (certificate.details) text(certificate.details, CX, y + 4, { size: 10.5, color: muted, align: 'center' })
  if (certificate.note) text(certificate.note, CX, y + (certificate.details ? -12 : 4), { size: 10.5, f: font.italic, color: muted, align: 'center' })

  // Signature row: date, seal, issuer or signatory.
  const rowY = 112, colW = 190, leftX = 205, rightX = W - 205
  const line = x => page.drawLine({ start: { x: x - colW / 2, y: rowY }, end: { x: x + colW / 2, y: rowY }, thickness: 0.7, color: faint })
  text(certificate.issued_on, leftX, rowY + 10, { size: 12, f: font.bold, align: 'center' })
  line(leftX)
  text('Date of issue', leftX, rowY - 16, { size: 8.5, f: font.bold, color: muted, align: 'center' })
  if (certificate.expires_on) text(`Valid until ${certificate.expires_on}`, leftX, rowY - 29, { size: 8.5, color: muted, align: 'center' })
  const signatory = certificate.signatory_name && printableName(certificate.signatory_name)
  const image = signatory && certificate.signature ? await embedSignature(doc, certificate.signature) : null
  if (image) {
    const scale = Math.min(150 / image.width, 42 / image.height, 1)
    page.drawImage(image, { x: rightX - image.width * scale / 2, y: rowY + 4, width: image.width * scale, height: image.height * scale })
  }
  if (signatory) {
    const title = certificate.signatory_title && printableName(certificate.signatory_title)
    if (image) {
      line(rightX)
      text(signatory, rightX, rowY - 16, { size: 10.5, f: font.bold, align: 'center' })
      if (title) text(title, rightX, rowY - 29, { size: 8.5, color: muted, align: 'center' })
    } else {
      text(signatory, rightX, rowY + 10, { size: 12, f: font.bold, align: 'center' })
      line(rightX)
      text(title || issuer.name, rightX, rowY - 16, { size: 8.5, f: font.bold, color: muted, align: 'center' })
    }
  } else {
    text(issuer.name, rightX, rowY + 10, { size: 12, f: font.bold, align: 'center' })
    line(rightX)
    text('Issued by', rightX, rowY - 16, { size: 8.5, f: font.bold, color: muted, align: 'center' })
  }
  seal(page, CX, rowY + 4, font, issuer.short)

  // Footer.
  text(`Certificate ID ${certificate.id}`, CX, 50, { size: 8, color: faint, align: 'center' })
  text(`Verify at ${verifyUrl.replace(/^https?:\/\//, '')}`, CX, 39, { size: 8, color: faint, align: 'center' })

  return { bytes: await doc.save() }
}

// A PNG or JPEG signature; anything else (or a broken file) is left off rather than failing the certificate.
async function embedSignature(doc, { bytes, type }) {
  try {
    return type === 'image/png' ? await doc.embedPng(bytes) : type === 'image/jpeg' ? await doc.embedJpg(bytes) : null
  } catch {
    return null
  }
}

// Guilloche-style rosette with a ring of text, drawn as vectors.
function seal(page, x, y, font, short = defaults.short_name) {
  const petal = 'M -40 0 A 40 13 0 1 0 40 0 A 40 13 0 1 0 -40 0 Z'
  for (let i = 0; i < 18; i++) {
    page.drawSvgPath(petal, { x, y, rotate: degrees(i * 10), borderColor: i % 2 ? rgb(0.078, 0.722, 0.651) : rgb(0.31, 0.275, 0.898), borderWidth: 0.45, borderOpacity: 0.55 })
  }
  page.drawCircle({ x, y, size: 31, color: rgb(1, 1, 1) })
  page.drawCircle({ x, y, size: 31, borderColor: rgb(0.31, 0.275, 0.898), borderWidth: 1.2, opacity: 0 })
  page.drawCircle({ x, y, size: 20, color: rgb(0.31, 0.275, 0.898) })
  page.drawSvgPath('M -7 0 L -2 5 L 8 -5', { x, y, borderColor: rgb(1, 1, 1), borderWidth: 2.4, borderLineCap: 1 })
  const label = pdfSafe(short).toUpperCase() + ' · VERIFIED · '
  const ring = label.length > 24 ? label : label.repeat(2), size = 5.6, radius = 25
  const chars = ring.split(''), step = 360 / chars.length
  chars.forEach((ch, i) => {
    const angle = 90 - i * step, rad = angle * Math.PI / 180, w = font.bold.widthOfTextAtSize(ch, size)
    const cx = x + radius * Math.cos(rad), cy = y + radius * Math.sin(rad)
    const rot = angle - 90, rr = rot * Math.PI / 180
    page.drawText(ch, { x: cx - (w / 2) * Math.cos(rr) + (size * 0.35) * Math.sin(rr), y: cy - (w / 2) * Math.sin(rr) - (size * 0.35) * Math.cos(rr),
      size, font: font.bold, color: rgb(0.31, 0.275, 0.898), rotate: degrees(rot) })
  })
}
