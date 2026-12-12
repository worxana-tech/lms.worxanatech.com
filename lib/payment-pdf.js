import { brandOf, defaults } from './platform-fields.js'
import { receiptMark } from './pdf-brand.js'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { PDFDocument, rgb } from 'pdf-lib'
import fontkit from '@pdf-lib/fontkit'
import { dateInIndia } from './dates.js'
import { formatInr, orderPayments } from './money.js'

export function receiptLines(order, activity, brand = brandOf(defaults)) {
  const { received, refunded, held } = orderPayments(order)
  const lines = [
    brand.legal,
    'Payment receipt',
    'Order: ' + order.id,
    'Course: ' + (order.item_title || order.courses?.title || 'Course order'),
    'First payment verified: ' + dateInIndia(order.paid_at),
  ]
  if (order.subtotal_paise != null) lines.push('Price before discount: ' + formatInr(order.subtotal_paise))
  if (order.coupon_code) lines.push('Coupon: ' + order.coupon_code + ' | Discount: ' + formatInr(order.discount_paise))
  lines.push('Tax: ' + formatInr(order.tax_paise || 0))
  lines.push('Order total: ' + formatInr(order.amount_paise))
  lines.push('Received: ' + formatInr(received))
  if (refunded > 0) lines.push('Refunded: ' + formatInr(refunded))
  lines.push('Net received: ' + formatInr(held))
  if (order.status === 'paid' && held < order.amount_paise) lines.push('Outstanding: ' + formatInr(order.amount_paise - held))
  if (order.status === 'paid' && held > order.amount_paise) lines.push('Excess received: ' + formatInr(held - order.amount_paise) + ' - contact ' + brand.short)
  lines.push('Bank transactions')
  for (const event of activity) {
    lines.push((event.kind === 'payment' ? 'Payment: ' : 'Refund: ') + formatInr(event.amount_paise))
    lines.push('Bank statement date: ' + dateInIndia(event.occurred_on))
    lines.push('Verified: ' + dateInIndia(event.recorded_at))
  }
  lines.push('Payment acknowledgement only. Contact ' + brand.short + ' for a tax invoice.')
  return lines
}

export async function createPaymentPdf(order, activity, brand = brandOf(defaults)) {
  const pdf = await PDFDocument.create()
  pdf.registerFontkit(fontkit)
  const fontBytes = await readFile(join(process.cwd(), 'assets/fonts/noto-sans-latin-400.ttf'))
  const font = await pdf.embedFont(fontBytes, { features: { liga: false, clig: false } })
  const supported = new Set(font.getCharacterSet())
  let page, y
  function addPage() { page = pdf.addPage([595, 842]); y = 790 }
  function draw(line, size = 11) {
    const text = line.replaceAll('₹', 'INR ')
    if (Array.from(text).some(ch => !supported.has(ch.codePointAt(0)))) {
      throw new Error('UNSUPPORTED_RECEIPT_TEXT')
    }
    let segment = ''
    for (const ch of text) {
      if (font.widthOfTextAtSize(segment + ch, size) > (y > 760 ? 440 : 490) && segment) {
        if (y < 55) addPage()
        page.drawText(segment, { x: 50, y, size, font, color: rgb(.08, .15, .2) })
        y -= 18
        segment = ch
      } else segment += ch
    }
    if (y < 55) addPage()
    page.drawText(segment, { x: 50, y, size, font, color: rgb(.08, .15, .2) })
    y -= 20
  }
  addPage()
  await receiptMark(pdf, page, brand.logo, font)
  receiptLines(order, activity, brand).forEach((line, i) => draw(line, i === 0 ? 16 : i === 1 ? 14 : 11))
  return pdf.save()
}
