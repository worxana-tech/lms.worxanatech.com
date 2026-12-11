import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PDFDocument } from 'pdf-lib'
import { createPaymentPdf, receiptLines } from '../lib/payment-pdf.js'

const order = { id: '00000000-0000-4000-8000-000000000042', item_title: 'ServiceNow',
  status: 'paid', amount_paise: 500000, subtotal_paise: 500000, tax_paise: 0,
  received_paise: 100000, refunded_paise: 0, paid_at: '2026-12-09T19:30:00Z' }
const activity = [{ kind: 'payment', amount_paise: 100000, occurred_on: '2026-12-09', recorded_at: '2026-12-09T19:30:00Z' }]

test('PDF receipt uses verified amounts, India dates and a clear tax disclaimer', async () => {
  const text = receiptLines(order, activity).join(' | ')
  assert.match(text, /First payment verified: 10 December 2026/)
  assert.match(text, /Bank statement date: 9 December 2026/)
  assert.match(text, /Outstanding: ₹4,000.00/)
  assert.match(text, /Payment acknowledgement only/)
  const bytes = await createPaymentPdf(order, activity)
  const pdf = await PDFDocument.load(bytes)
  assert.ok(pdf.getPageCount() >= 1)
})

test('PDF receipt reports refunds and excess without requesting more money', () => {
  const text = receiptLines({ ...order, received_paise: 700000, refunded_paise: 100000 }, activity).join(' | ')
  assert.match(text, /Refunded: ₹1,000.00/)
  assert.match(text, /Net received: ₹6,000.00/)
  assert.match(text, /Excess received: ₹1,000.00/)
  assert.doesNotMatch(text, /Outstanding:/)
})

test('unsupported scripts are refused instead of silently changing receipt details', async () => {
  await assert.rejects(() => createPaymentPdf({ ...order, item_title: 'తెలుగు' }, activity), /UNSUPPORTED_RECEIPT_TEXT/)
})
