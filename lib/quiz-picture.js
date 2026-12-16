import sharp from 'sharp'

// Decode the pixels. Filenames, client MIME types and a matching prefix are not sufficient.
export async function normalizeQuizPicture(bytes, { pdf = false } = {}) {
  if (!bytes?.length || bytes.length > (pdf ? 2 : 20) * 1024 * 1024) throw new Error('Invalid picture size')
  const image = sharp(bytes, { limitInputPixels: 25000000, failOn: 'error', pages: 1 })
  const { format } = await image.metadata()
  if (pdf ? format !== 'png' : !['png', 'jpeg', 'webp', 'gif'].includes(format)) throw new Error('Unsupported picture')
  for (const width of [1600, 1200, 800]) {
    const scaled = image.clone().rotate().resize({ width, height: 2400, fit: 'inside', withoutEnlargement: true })
    const buffer = await scaled.webp({ quality: 87 }).toBuffer()
    if (buffer.length < 2097152) return buffer
  }
  throw new Error('Picture too large')
}

export async function picturePreview(bytes) {
  const thumbnail = await sharp(bytes)
    .resize(160, 100, { fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 75 })
    .toBuffer()
  return 'data:image/webp;base64,' + thumbnail.toString('base64')
}
