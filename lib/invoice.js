import { brandOf, defaults } from './platform-fields.js'
import { orderNumber } from './order-number.js'
import { drawLogo } from './pdf-brand.js'
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib'
import { pdfSafe, printableName } from './pdf-text.js'

export { pdfSafe }

// A deployment value is used only when the corresponding override is blank.
export function invoiceIssuer(env = process.env, settings = {}) {
  const row = { ...defaults, ...settings }
  const brand = brandOf(row)
  const site = (() => { try { const url = new URL(env.APP_URL); return url.protocol === 'https:' ? url.host : null } catch { return null } })()
  return {
    name: settings.invoice_name?.trim() || env.INVOICE_BUSINESS_NAME?.trim() || row.legal_name,
    brand: brand.full,
    short: brand.short,
    logo: settings.brand?.logo,
    address: settings.invoice_address?.trim() || env.INVOICE_ADDRESS?.trim() || row.support_address?.replace(/\r?\n/g, ', '),
    email: settings.invoice_email?.trim() || env.INVOICE_EMAIL?.trim() || row.support_email,
    gstin: (settings.invoice_gstin?.trim() || env.INVOICE_GSTIN?.trim())?.toUpperCase() || null,
    site,
  }
}

// Indian financial year (April to March) of a timestamp, read in IST: "2026-27".
export function financialYear(value) {
  const ist = new Date(Date.parse(value) + 330 * 60000)
  const year = ist.getUTCFullYear(), start = ist.getUTCMonth() >= 3 ? year : year - 1
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`
}

// Stable, unique per order. If Worxana registers for GST, replace with a gap-free sequence from the database.
export function invoiceNumber(order) {
  return `WX/${financialYear(order.paid_at)}/${BigInt('0x' + order.id.replaceAll('-', '')).toString(36).toUpperCase().padStart(25, '0')}`
}

const ones = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve',
  'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen']
const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety']
function belowHundred(n) { return n < 20 ? ones[n] : tens[Math.floor(n / 10)] + (n % 10 ? `-${ones[n % 10]}` : '') }
function belowThousand(n) {
  const h = Math.floor(n / 100), rest = n % 100
  return [h ? `${ones[h]} Hundred` : '', rest ? belowHundred(rest) : ''].filter(Boolean).join(' ')
}
function indianWords(n) {
  if (n === 0) return 'Zero'
  const parts = []
  for (const [size, label] of [[1e7, 'Crore'], [1e5, 'Lakh'], [1e3, 'Thousand']]) {
    if (n >= size) { parts.push(`${indianWords(Math.floor(n / size))} ${label}`); n %= size }
  }
  if (n) parts.push(belowThousand(n))
  return parts.join(' ')
}
// 1199920 paise -> "Indian Rupees Eleven Thousand Nine Hundred Ninety-Nine and Twenty Paise Only"
export function amountInWords(paise) {
  const rupees = Math.floor(paise / 100), rest = paise % 100
  return `Indian Rupees ${indianWords(rupees)}${rest ? ` and ${belowHundred(rest)} Paise` : ''} Only`
}

// Match the live order's net receipt and reconciliation rules.
export function invoicePaymentSummary(order) {
  const received = Number(order.received_paise ?? order.amount_paise)
  const refunded = Number(order.refunded_paise ?? 0)
  const held = received - refunded
  const total = Number(order.amount_paise)
  const balance = order.status === 'paid' ? Math.max(0, total - held) : 0
  const excess = Math.max(0, held - total)
  const status = order.status === 'refunded' || (refunded > 0 && held === 0) ? 'REFUNDED'
    : order.status === 'cancelled' || order.status === 'failed' ? 'ORDER CLOSED'
    : excess > 0 ? 'RECONCILIATION REQUIRED'
    : balance > 0 ? 'PARTIALLY PAID'
    : refunded > 0 && held < total ? 'PARTLY REFUNDED' : 'PAID'
  return { received, refunded, held, balance, excess, status }
}

const number = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export const inr = paise => number.format(paise / 100)


const ink = rgb(0.043, 0.075, 0.141), muted = rgb(0.337, 0.384, 0.486), faint = rgb(0.58, 0.62, 0.7)
const line = rgb(0.886, 0.902, 0.937), panel = rgb(0.957, 0.965, 0.988), indigo = rgb(0.31, 0.275, 0.898)
const teal = rgb(0.078, 0.722, 0.651), green = rgb(0.059, 0.463, 0.431), greenBg = rgb(0.906, 0.973, 0.961)

export async function buildInvoicePdf({ order, learner, payments = [], issuer = invoiceIssuer(), now = new Date() }) {
  if (!printableName(order.title)) throw new Error('UNSUPPORTED_INVOICE_TITLE')
  const doc = await PDFDocument.create()
  const number = invoiceNumber(order)
  doc.setTitle(`Invoice ${number}`); doc.setAuthor(issuer.name); doc.setSubject(pdfSafe(order.title))
  doc.setCreator(issuer.brand); doc.setProducer(issuer.brand); doc.setCreationDate(now)
  const page = doc.addPage([595.28, 841.89])
  const regular = await doc.embedFont(StandardFonts.Helvetica)
  const bold = await doc.embedFont(StandardFonts.HelveticaBold)
  const W = 595.28, L = 48, R = W - 48

  const text = (value, x, y, { size = 9.5, font = regular, color = ink, align = 'left' } = {}) => {
    const safe = pdfSafe(value)
    const width = font.widthOfTextAtSize(safe, size)
    page.drawText(safe, { x: align === 'right' ? x - width : align === 'center' ? x - width / 2 : x, y, size, font, color })
    return width
  }
  const wrap = (value, width, size, font = regular) => {
    const words = pdfSafe(value).split(' '), lines = []
    let current = ''
    for (const word of words) {
      const next = current ? `${current} ${word}` : word
      if (font.widthOfTextAtSize(next, size) <= width) { current = next; continue }
      if (current) { lines.push(current); current = '' }
      for (const ch of word) {
        if (current && font.widthOfTextAtSize(current + ch, size) > width) { lines.push(current); current = '' }
        current += ch
      }
    }
    if (current) lines.push(current)
    return lines
  }
  const pill = (label, x, y, { fg, bg, size = 8 }) => {
    const w = bold.widthOfTextAtSize(label, size) + 16, h = size + 9
    page.drawSvgPath(roundRect(w, h, h / 2), { x, y: y + h, color: bg })
    text(label, x + 8, y + 4.6, { size, font: bold, color: fg })
    return w
  }

  // Accent bar.
  page.drawRectangle({ x: 0, y: 835.89, width: W * 0.68, height: 6, color: indigo })
  page.drawRectangle({ x: W * 0.68, y: 835.89, width: W * 0.32, height: 6, color: teal })

  // Issuer.
  if (!await drawLogo(doc, page, issuer.logo, L, 764, 36)) {
    page.drawSvgPath(roundRect(36, 36, 9), { x: L, y: 800, color: indigo })
    text('W', L + 18, 777, { size: 18, font: bold, color: rgb(1, 1, 1), align: 'center' })
  }
  const fitSize = (value, size, width, font = regular) => Math.min(size, width / font.widthOfTextAtSize(pdfSafe(value), 1))
  text(issuer.name, L + 48, 786, { size: fitSize(issuer.name, 13.5, 300, bold), font: bold })
  text(`${issuer.brand} · ServiceNow training`, L + 48, 772, { size: 8.5, color: muted })
  const contact = [issuer.address, issuer.email + (issuer.site ? `  ·  ${issuer.site}` : ''), issuer.gstin && `GSTIN ${issuer.gstin}`].filter(Boolean)
  const lines = contact.flatMap(row => wrap(row, 255, 8.5))
  let y = 742
  const leading = Math.min(12.5, 55 / Math.max(1, lines.length - 1))
  for (const part of lines) {
    text(part, L, y, { size: Math.min(leading, 8.5), color: muted })
    y -= leading
  }

  // Title block.
  text('INVOICE', R, 780, { size: 24, font: bold, align: 'right' })
  const { received, refunded, held, balance, excess, status } = invoicePaymentSummary(order)
  const sw = bold.widthOfTextAtSize(status, 8) + 16
  pill(status, R - sw, 752, status === 'PAID' ? { fg: green, bg: greenBg } : { fg: rgb(0.573, 0.251, 0.055), bg: rgb(1, 0.957, 0.886) })
  y = 728
  for (const [k, v] of [['Invoice no.', number], ['Invoice date', order.paid_on]]) {
    text(k, R - 230, y, { size: 8, color: muted }); text(v, R, y, { size: 7, font: bold, align: 'right' }); y -= 13.5
  }

  page.drawLine({ start: { x: L, y: 680 }, end: { x: R, y: 680 }, thickness: 0.8, color: line })

  // Billed to / payment.
  const label = (value, x, yy) => text(value.toUpperCase(), x, yy, { size: 7.5, font: bold, color: faint })
  label('Billed to', L, 656)
  // A name the PDF fonts cannot draw (for example in Telugu script) falls back to the email address.
  const billedName = printableName(learner.name)
  text(billedName || learner.email || 'Learner', L, 640, { size: 11, font: bold })
  if (billedName && learner.email) text(learner.email, L, 626, { size: 9, color: muted })
  const px = 330
  label('Payment', px, 656)
  text('UPI / bank transfer', px, 640, { size: 11, font: bold })
  text(`Payment verified on ${order.paid_on}`, px, 626, { size: 9, color: muted })
  text(`Order ${orderNumber(order.id)}`, px, 613, { size: 8, color: faint })

  // Items table.
  const sac = false // SAC must be confirmed by Worxana before it is printed.
  const cols = { n: L + 12, desc: L + 40, sac: R - 170, qty: R - 104, amt: R - 12 }
  y = 578
  page.drawSvgPath(roundRect(R - L, 26, 6), { x: L, y: y + 8, color: panel })
  for (const [k, x, align] of [['#', cols.n, 'left'], ['Description', cols.desc, 'left'], ...(sac ? [['SAC', cols.sac, 'left']] : []), ['Qty', cols.qty, 'right'], ['Amount (INR)', cols.amt, 'right']]) {
    text(k, x, y - 9, { size: 8, font: bold, color: muted, align })
  }
  y -= 40
  const lineAmount = order.subtotal_paise ?? order.amount_paise - (order.tax_paise ?? 0) + (order.discount_paise ?? 0)
  text('1', cols.n, y, { size: 9.5 })
  const descWidth = (sac ? cols.sac : cols.qty - 40) - cols.desc - 10
  const titleLines = wrap(order.title, descWidth, 10.5, bold)
  titleLines.forEach((row, i) => text(row, cols.desc, y - i * 13, { size: 10.5, font: bold }))
  let dy = y - titleLines.length * 13
  for (const row of wrap(order.subtitle, descWidth, 8.5)) { text(row, cols.desc, dy, { size: 8.5, color: muted }); dy -= 12 }
  if (order.access) for (const row of wrap(order.access, descWidth, 8.5)) { text(row, cols.desc, dy, { size: 8.5, color: muted }); dy -= 12 }
  if (sac) text('999293', cols.sac, y, { size: 9.5 })
  text('1', cols.qty, y, { size: 9.5, align: 'right' })
  text(inr(lineAmount), cols.amt, y, { size: 10, font: bold, align: 'right' })
  y = dy - 10
  page.drawLine({ start: { x: L, y }, end: { x: R, y }, thickness: 0.8, color: line })

  // Totals.
  y -= 22
  const totalsTop = y
  const tx = R - 230
  const row = (k, v, opts = {}) => { text(k, tx, y, { size: 9.5, color: opts.strong ? ink : muted, font: opts.strong ? bold : regular }); text(v, R - 12, y, { size: opts.size ?? 9.5, font: bold, align: 'right', color: opts.color ?? ink }); y -= opts.gap ?? 17 }
  row('Subtotal', inr(lineAmount))
  if (order.discount_paise > 0) row(`Discount${order.coupon_code ? ` (${order.coupon_code})` : ''}`, `- ${inr(order.discount_paise)}`, { color: green })
  if (order.tax_paise > 0) {
    const base = order.amount_paise - order.tax_paise
    const rate = base > 0 ? Math.round(order.tax_paise / base * 10000) / 100 : null
    row(rate ? `Tax (${rate}%)` : 'Tax', inr(order.tax_paise))
  }
  y += 4
  page.drawSvgPath(roundRect(R - tx + 12, 30, 7), { x: tx - 12, y: y + 2, color: panel })
  y -= 18
  text('Total', tx, y, { size: 11, font: bold }); text(`INR ${inr(order.amount_paise)}`, R - 12, y, { size: 12.5, font: bold, align: 'right' })
  y -= 26
  row('Amount received', inr(received))
  if (refunded > 0) row('Refunded', `- ${inr(refunded)}`)
  if (refunded > 0) row('Net received', inr(held))
  if (excess > 0) row('Excess to reconcile', inr(excess))
  row('Balance due', inr(balance), { gap: 22 })

  // Amount in words (left of totals).
  const wordsTop = totalsTop
  label('Amount in words', L, wordsTop)
  wrap(amountInWords(order.amount_paise), tx - L - 40, 9, bold).forEach((rowText, i) => text(rowText, L, wordsTop - 15 - i * 12.5, { size: 9, font: bold }))

  // Payments received.
  if (payments.length) {
    y -= 6
    label('Payments received', L, y); y -= 8
    page.drawLine({ start: { x: L, y }, end: { x: R, y }, thickness: 0.6, color: line }); y -= 15
    const shown = Math.max(0, Math.min(8, Math.floor((y - 135) / 15)))
    for (const p of payments.slice(0, shown)) {
      text(p.date, L, y, { size: 9 })
      text(p.kind === 'payment' ? 'Payment received (UPI / bank transfer)' : 'Refund issued', L + 120, y, { size: 9, color: muted })
      text(`${p.kind === 'payment' ? '' : '- '}${inr(p.amount_paise)}`, R - 12, y, { size: 9, font: bold, align: 'right' })
      y -= 15
    }
    if (payments.length > shown) text(`Showing ${shown} of ${payments.length}; see the receipt for the complete history.`, L, y, { size: 8, color: muted })
  }

  // Footer.
  page.drawLine({ start: { x: L, y: 92 }, end: { x: R, y: 92 }, thickness: 0.8, color: line })
  text(`Thank you for learning with ${issuer.brand}.`, L, 74, { size: 10, font: bold })
  const enquiry = `Questions about this invoice? Write to ${issuer.email} and quote ${number}.`
  text(enquiry, L, 60, { size: fitSize(enquiry, 8.5, R - L), color: muted })
  text('Payment record only. Contact ' + (issuer.short || defaults.short_name) + ' for a GST tax invoice.', L, 46, { size: 8, color: faint })
  text(`Generated ${order.generated_on}`, R, 46, { size: 8, color: faint, align: 'right' })

  return { bytes: await doc.save(), number }
}

// SVG path for a rounded rectangle whose top-left corner is the drawing origin (pdf-lib flips y for SVG paths).
function roundRect(w, h, r) {
  return `M ${r} 0 H ${w - r} Q ${w} 0 ${w} ${r} V ${h - r} Q ${w} ${h} ${w - r} ${h} H ${r} Q 0 ${h} 0 ${h - r} V ${r} Q 0 0 ${r} 0 Z`
}
