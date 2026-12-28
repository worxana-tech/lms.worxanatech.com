import test from 'node:test'
import assert from 'node:assert/strict'
import { PDFDocument, decodePDFRawStream } from 'pdf-lib'
import { amountInWords, buildInvoicePdf, financialYear, inr, invoiceIssuer, invoiceNumber, invoicePaymentSummary, pdfSafe } from '../lib/invoice.js'
import { orderNumber } from '../lib/order-number.js'

test('amounts are written in Indian words', () => {
  assert.equal(amountInWords(1199920), 'Indian Rupees Eleven Thousand Nine Hundred Ninety-Nine and Twenty Paise Only')
  assert.equal(amountInWords(0), 'Indian Rupees Zero Only')
  assert.equal(amountInWords(100), 'Indian Rupees One Only')
  assert.equal(amountInWords(1234567800), 'Indian Rupees One Crore Twenty-Three Lakh Forty-Five Thousand Six Hundred Seventy-Eight Only')
  assert.equal(inr(1199920), '11,999.20')
  assert.equal(inr(123456700), '12,34,567.00')
})

test('financial year turns over at midnight IST on 1 April', () => {
  assert.equal(financialYear('2026-03-31T18:29:00Z'), '2025-26')
  assert.equal(financialYear('2026-03-31T18:31:00Z'), '2026-27')
  assert.equal(financialYear('2099-12-31T00:00:00Z'), '2099-00')
  assert.equal(invoiceNumber({ id: 'd3fad658-d1a3-4ee5-8c8e-4509d3d8b81a', paid_at: '2026-12-11T06:40:00Z' }), 'WX/2026-27/CJSFP3NBIFIW9ZMJ9AOX2D3BU')
})

test('text is made safe for the built-in PDF fonts', () => {
  assert.equal(pdfSafe('₹9,999 course'), 'INR 9,999 course')
  assert.equal(pdfSafe('Café – ServiceNow 🚀 பயிற்சி'), 'Café – ServiceNow')
  assert.equal(pdfSafe('A 🚀 B\n\tC'), 'A B C')
  assert.equal(pdfSafe(null), '')
})

test('issuer details only show what is configured', () => {
  const plain = invoiceIssuer({ APP_URL: 'http://localhost:3000' })
  assert.equal(plain.name, 'Worxana Technologies LLP')
  assert.equal(plain.gstin, null)
  assert.equal(plain.site, null)
  const configured = invoiceIssuer({ APP_URL: 'https://lms.worxanatech.com', INVOICE_GSTIN: ' 37abcde1234f1z5 ' })
  assert.equal(configured.gstin, '37ABCDE1234F1Z5')
  assert.equal(configured.site, 'lms.worxanatech.com')
})

test('builds a one-page A4 invoice PDF', async () => {
  const { bytes, number } = await buildInvoicePdf({
    order: {
      id: 'd3fad658-d1a3-4ee5-8c8e-4509d3d8b81a', paid_at: '2026-12-11T06:40:00Z',
      title: 'ITSM Implementation Specialist', subtitle: 'Online course enrolment',
      subtotal_paise: 1499900, coupon_code: 'LAUNCH20', discount_paise: 299980, tax_paise: 0,
      amount_paise: 1199920, received_paise: 1199920, refunded_paise: 0,
      paid_on: '11 December 2026', generated_on: '11 December 2026',
    },
    learner: { name: 'Priya Sharma', email: 'priya@example.com' },
    payments: [{ date: '11 December 2026', kind: 'payment', amount_paise: 1199920 }],
    issuer: invoiceIssuer({}),
    now: new Date('2026-12-11T07:00:00Z'),
  })
  assert.equal(number, 'WX/2026-27/CJSFP3NBIFIW9ZMJ9AOX2D3BU')
  assert.equal(Buffer.from(bytes.slice(0, 5)).toString(), '%PDF-')
  const pdf = await PDFDocument.load(bytes)
  assert.equal(pdf.getPageCount(), 1)
  assert.deepEqual(pdf.getPage(0).getSize(), { width: 595.28, height: 841.89 })
  assert.equal(pdf.getTitle(), 'Invoice WX/2026-27/CJSFP3NBIFIW9ZMJ9AOX2D3BU')
})

test('invoice reflects partial, excess, refunded and duplicate-refund bank events', () => {
  const order = { amount_paise: 500000, status: 'paid' }
  assert.deepEqual(invoicePaymentSummary({ ...order, received_paise: 100000, refunded_paise: 0 }), { received: 100000, refunded: 0, held: 100000, balance: 400000, excess: 0, status: 'PARTIALLY PAID' })
  assert.equal(invoicePaymentSummary({ ...order, received_paise: 600000, refunded_paise: 0 }).status, 'RECONCILIATION REQUIRED')
  assert.equal(invoicePaymentSummary({ ...order, received_paise: 600000, refunded_paise: 100000 }).status, 'PAID')
  assert.equal(invoicePaymentSummary({ ...order, status: 'refunded', received_paise: 500000, refunded_paise: 500000 }).balance, 0)
  assert.equal(invoicePaymentSummary({ ...order, status: 'cancelled', received_paise: 100000, refunded_paise: 0 }).status, 'ORDER CLOSED')
  assert.notEqual(invoiceNumber({ id: 'd3fad658-0000-4000-8000-000000000001', paid_at: '2026-12-11T06:40:00Z' }), invoiceNumber({ id: 'd3fad658-0000-4000-8000-000000000002', paid_at: '2026-12-11T06:40:00Z' }))
})

test('invoice settings override deployment defaults and handle missing GSTIN', () => {
  const env = { INVOICE_BUSINESS_NAME: 'Fallback', INVOICE_EMAIL: 'env@example.invalid',
    INVOICE_ADDRESS: 'Address', INVOICE_GSTIN: '37ABCDE1234F1Z5' }
  const configured = invoiceIssuer(env, { short_name: 'Example', product_name: 'Academy', invoice_name: 'Issuer',
    invoice_email: 'billing@example.invalid', invoice_address: 'Desk 1', invoice_gstin: '29abcde1234f1z4' })
  assert.equal(configured.brand, 'Example Academy')
  assert.equal(configured.name, 'Issuer')
  assert.equal(configured.email, 'billing@example.invalid')
  assert.equal(configured.address, 'Desk 1')
  assert.equal(configured.gstin, '29ABCDE1234F1Z4')
  const fallback = invoiceIssuer(env, { invoice_name: null, invoice_address: '', invoice_email: ' ', invoice_gstin: '' })
  assert.deepEqual([fallback.name, fallback.address, fallback.email, fallback.gstin], ['Fallback', 'Address', 'env@example.invalid', '37ABCDE1234F1Z5'])
  assert.equal(invoiceIssuer({}, { invoice_gstin: '' }).gstin, null)
})

test('people read a short order number, on the page and in the PDF', async () => {
  const id = 'd3fad658-d1a3-4ee5-8c8e-4509d3d8b81a'
  assert.equal(orderNumber(id), 'D3FAD658')
  const { bytes, number } = await buildInvoicePdf({
    order: { id, paid_at: '2026-12-11T06:40:00Z', title: 'Course', subtitle: 'Online course enrolment', subtotal_paise: 100000, coupon_code: null,
      discount_paise: 0, tax_paise: 0, amount_paise: 100000, received_paise: 100000, refunded_paise: 0, paid_on: '11 December 2026', generated_on: '11 December 2026' },
    learner: { name: 'Priya Sharma', email: 'priya@example.com' },
    payments: [{ date: '11 December 2026', kind: 'payment', amount_paise: 100000 }], issuer: invoiceIssuer({}),
  })
  const pdf = await PDFDocument.load(bytes)
  const drawn = pdf.context.enumerateIndirectObjects().filter(([, item]) => item.contents && item.dict)
    .map(([, item]) => { try { return Buffer.from(decodePDFRawStream(item).decode()).toString('latin1') } catch { return '' } })
    .join('\n').replace(/<([0-9A-Fa-f]+)> Tj/g, (_, hex) => '(' + Buffer.from(hex, 'hex').toString('latin1') + ')')
  assert.match(drawn, /\(Order D3FAD658\)/)
  assert.doesNotMatch(drawn, new RegExp(id, 'i'))
  // The invoice number is a separate, permanent number and still comes from the whole id.
  assert.equal(number, invoiceNumber({ id, paid_at: '2026-12-11T06:40:00Z' }))
})
