'use server'

import { updateTag } from 'next/cache'
import sharp from 'sharp'
import { requireSuperAdmin } from '../../../lib/course-access'
import { sections, images, requiredFields } from '../../../lib/platform-fields'
import { socialError } from '../../../lib/social-links'
import { paymentDetails } from '../../../lib/platform-payment'
import { platformSettings, platformTag } from '../../../lib/platform-settings'

const formats = { 'image/png': 'png', 'image/jpeg': 'jpeg', 'image/webp': 'webp' }

async function validateImage(field, file) {
  const max = field === 'qr_path' ? 2 : 1
  if (file.size > max * 1048576 || !Object.hasOwn(formats, file.type)) return null
  const bytes = Buffer.from(await file.arrayBuffer())
  // Reject non-raster input before handing anything to the image decoder.
  const signature = bytes.subarray(0, 3).toString('hex')
  if (!['89504e', 'ffd8ff', '524946'].includes(signature)) return null
  try {
    const image = sharp(bytes, { limitInputPixels: 20000000 })
    const info = await image.metadata()
    if (info.format !== formats[file.type] || info.pages > 1) return null
    await image.stats()
    return bytes
  } catch { return null }
}

export async function saveSettings(section, previous, form) {
  const { client } = await requireSuperAdmin(true)
  if (!Object.hasOwn(sections, section)) return { error: 'Unknown section.' }
  const changes = {}
  for (const [field, label, limit] of sections[section]) {
    const value = form.get(field)
    if (typeof value !== 'string' || value.trim().length > limit || (requiredFields.includes(field) && !value.trim())) {
      return { error: 'Check ' + label + ' and try again.', field }
    }
    changes[field] = value.trim() || null
    const problem = socialError(field, changes[field])
    if (problem) return { error: problem, field }
  }
  if (changes.invoice_gstin) changes.invoice_gstin = changes.invoice_gstin.toUpperCase()
  if (changes.hero_highlight && !changes.hero_headline?.endsWith(changes.hero_highlight)) {
    return { error: 'The highlighted text must match the end of the headline.', field: 'hero_highlight' }
  }
  const files = []
  for (const [field, label] of images[section] || []) {
    const file = form.get(field)
    if (file?.size) {
      const bytes = await validateImage(field, file)
      if (!bytes) return { error: label + ' needs a valid PNG, JPEG or WebP within the size limit.', field }
      files.push({ field, bytes, type: file.type })
    } else if (form.get(field + '_choice') === 'remove') changes[field] = null
  }
  if (section === 'payments') {
    const current = await platformSettings()
    if (current.unavailable) return { error: 'Reload the payment settings before saving.' }
    if (current.qr_path && !files.length && changes.qr_path !== null &&
        paymentDetails(current).vpa !== paymentDetails(changes).vpa) {
      return { error: 'Replace or remove the existing QR when changing the UPI ID.', field: 'qr_path' }
    }
  }
  const bucket = client.storage.from('platform-media')
  const uploaded = []
  const clean = async paths => {
    if (!paths.length) return true
    try { return !(await bucket.remove(paths)).error } catch { return false }
  }
  try {
    for (const { field, bytes, type } of files) {
      const path = field.replace('_path', '') + '/' + crypto.randomUUID() + '.' + (type === 'image/jpeg' ? 'jpg' : formats[type])
      const { error } = await bucket.upload(path, bytes, { contentType: type, upsert: false })
      if (error) throw new Error('upload')
      uploaded.push(path)
      changes[field] = path
    }
    const { data: before, error } = await client.rpc('save_platform_settings', { changes })
    if (error) {
      await clean(uploaded)
      return { error: error.code === '22023' ? 'Check the contact, GSTIN or payment details in this section.' : 'Could not save. Reload and try again.' }
    }
    updateTag(platformTag)
    const removed = await clean(Object.keys(before).filter(key => key in changes && before[key] && before[key] !== changes[key]).map(key => before[key]))
    return removed ? { saved: true } : { error: 'Saved, but an old image could not be removed. Contact support.' }
  } catch {
    // Storage policy protects any file referenced by a committed row, including on a lost RPC response.
    await clean(uploaded)
    return { error: 'Could not confirm the save. Reload and check this section.' }
  }
}
