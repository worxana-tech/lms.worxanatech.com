import test from 'node:test'
import assert from 'node:assert/strict'
import { PDFDocument } from 'pdf-lib'
import { buildCertificatePdf, certificateFileName, printableName } from '../lib/certificate.js'

const certificate = {
  id: 'd3fad658-d1a3-4ee5-8c8e-4509d3d8b81a', learner_name: 'Priya Sharma', course_title: 'CMDB and Discovery Essentials',
  issued_on: '11 December 2026', details: 'Beginner level · 8 hours of learning',
}
const verifyUrl = 'https://lms.worxanatech.com/certificates/d3fad658-d1a3-4ee5-8c8e-4509d3d8b81a'

test('only names the PDF fonts can draw exactly are printable', () => {
  assert.equal(printableName('  Priya   Sharma '), 'Priya Sharma')
  assert.equal(printableName('Zoë Müller'), 'Zoë Müller')
  assert.equal(printableName('ప్రియ శర్మ'), null)
  assert.equal(printableName('Priya 🎓'), null)
  assert.equal(printableName(''), null)
  assert.equal(printableName(null), null)
})

test('certificate file names are plain ASCII', () => {
  assert.equal(certificateFileName('ITSM: Incident & Change (2026)'), 'Worxana-Certificate-ITSM-Incident-Change-2026.pdf')
  assert.equal(certificateFileName('పాఠం'), 'Worxana-Certificate.pdf')
})

test('builds a one-page landscape A4 certificate', async () => {
  const { bytes } = await buildCertificatePdf({ certificate, verifyUrl, now: new Date('2026-12-11T07:00:00Z') })
  assert.equal(Buffer.from(bytes.slice(0, 5)).toString(), '%PDF-')
  const pdf = await PDFDocument.load(bytes)
  assert.equal(pdf.getPageCount(), 1)
  assert.deepEqual(pdf.getPage(0).getSize(), { width: 841.89, height: 595.28 })
  assert.equal(pdf.getTitle(), 'Certificate of completion: CMDB and Discovery Essentials')
  assert.equal(pdf.getSubject(), 'Awarded to Priya Sharma')
})

test('long names and titles still fit, and unprintable names are refused', async () => {
  const long = { ...certificate, learner_name: 'Venkata Sai Lakshmi Narasimha Chowdary Bhimavarapu Subrahmanyam', course_title: 'A'.repeat(20) + ' ' + 'Very long course title '.repeat(8), details: null }
  const { bytes } = await buildCertificatePdf({ certificate: long, verifyUrl })
  assert.equal((await PDFDocument.load(bytes)).getPageCount(), 1)
  await assert.rejects(buildCertificatePdf({ certificate: { ...certificate, learner_name: 'ప్రియ' }, verifyUrl }), /cannot be drawn/)
})

test('refuses long unbreakable names and unsupported course titles rather than truncating them', async () => {
  await assert.rejects(buildCertificatePdf({ certificate: { ...certificate, learner_name: 'W'.repeat(120) }, verifyUrl }), /CERTIFICATE_NAME_TOO_LONG/)
  await assert.rejects(buildCertificatePdf({ certificate: { ...certificate, course_title: 'తెలుగు' }, verifyUrl }), /cannot be drawn/)
})

test('prints the signatory, signature, custom line and expiry, and skips a broken signature file', async () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')
  const signed = { ...certificate, note: 'Delivered with our training partners', signatory_name: 'Priya Rao', signatory_title: 'Head of Training',
    signature: { bytes: png, type: 'image/png' }, expires_on: '11 December 2027' }
  const { bytes } = await buildCertificatePdf({ certificate: signed, verifyUrl })
  const pdf = await PDFDocument.load(bytes)
  assert.equal(pdf.getPageCount(), 1)
  assert.ok(bytes.length > (await buildCertificatePdf({ certificate, verifyUrl })).bytes.length, 'the signature image is embedded')
  const broken = await buildCertificatePdf({ certificate: { ...signed, signature: { bytes: new Uint8Array([1, 2, 3]), type: 'image/png' } }, verifyUrl })
  assert.equal((await PDFDocument.load(broken.bytes)).getPageCount(), 1)
})

test('the details line lists level, hours, score and grade saved on the certificate', async () => {
  const { certificateDetails } = await import('../lib/certificate-details.js')
  assert.equal(certificateDetails({ level: 'beginner', hours: 7.5, score: 86.25, grade: 'Merit' }),
    'Beginner level · 7 h 30 min of learning · Score 86.3% · Grade: Merit')
  assert.equal(certificateDetails({ level: '', hours: 8, score: null, grade: null }), '8 hours of learning')
  assert.equal(certificateDetails({ level: null, hours: null, score: 0, grade: null }), 'Score 0%')
})
