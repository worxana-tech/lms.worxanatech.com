import 'server-only'
import { randomUUID } from 'node:crypto'

export async function coursePicture(client, user, file) {
  if (!file?.size) return {}
  if (file.size > 2097152) return { error: 'invalid-picture' }
  const bytes = Buffer.from(await file.slice(0, 12).arrayBuffer())
  const type = file.type === 'image/png' && bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' ? 'png'
    : file.type === 'image/jpeg' && bytes.subarray(0, 3).toString('hex') === 'ffd8ff' ? 'jpg'
    : file.type === 'image/webp' && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP' ? 'webp' : null
  if (!type) return { error: 'invalid-picture' }
  const bucket = client.storage.from('course-media')
  const path = user.id + '/' + randomUUID() + '.' + type
  const { error } = await bucket.upload(path, file, { contentType: file.type, upsert: false })
  if (error) return { error: 'picture-error' }
  return { thumbnail_url: bucket.getPublicUrl(path).data.publicUrl }
}
