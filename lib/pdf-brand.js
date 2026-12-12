import sharp from 'sharp'
import { rgb } from 'pdf-lib'

// The URL is constructed from the trusted Supabase origin and the constrained
// object path. Decode once into a bounded, PDF-compatible PNG (including WebP).
export async function drawLogo(doc, page, url, x, y, size) {
  if (!url) return false
  try {
    const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(5000) })
    if (!response.ok) return false
    const bytes = Buffer.from(await response.arrayBuffer())
    if (bytes.length > 1048576) return false
    const png = await sharp(bytes, { limitInputPixels: 20000000 }).resize(240, 240, { fit: 'inside' }).png().toBuffer()
    const image = await doc.embedPng(png)
    const fit = image.scaleToFit(size, size)
    page.drawImage(image, { x: x + (size - fit.width) / 2, y: y + (size - fit.height) / 2, ...fit })
    return true
  } catch { return false }
}

export async function receiptMark(doc, page, logo, font) {
  if (await drawLogo(doc, page, logo, 503, 767, 36)) return
  page.drawRectangle({ x: 503, y: 767, width: 36, height: 36, color: rgb(.31, .275, .898) })
  page.drawText('W', { x: 513, y: 779, size: 17, font, color: rgb(1, 1, 1) })
}
