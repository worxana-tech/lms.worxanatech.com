import 'server-only'
import { randomUUID } from 'node:crypto'

const SIGNATURE_TYPES = {
  'image/png': { extension: 'png', valid: bytes => bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  'image/jpeg': { extension: 'jpg', valid: bytes => bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff },
}

export async function saveSignature(client, course, signature) {
  if (!signature?.size) return {}
  const type = SIGNATURE_TYPES[signature.type]
  if (!type || signature.size > 1048576 || !type.valid(Buffer.from(await signature.slice(0, 8).arrayBuffer())))
    return { error: 'Choose a PNG or JPEG signature up to 1 MB.' }
  const path = course + '/' + randomUUID() + '.' + type.extension
  const { error } = await client.storage.from('certificate-media').upload(path, signature, { contentType: signature.type, cacheControl: '3600' })
  return error ? { error: 'Choose the signature and try uploading again.' } : { certificate_signature_path: path }
}
