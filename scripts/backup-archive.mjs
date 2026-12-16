import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createReadStream, openAsBlob } from 'node:fs'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { createInterface } from 'node:readline'
import { createClient } from '@supabase/supabase-js'

function required(key) {
  if (!process.env[key]) throw new Error(`Set ${key}`)
  return process.env[key]
}

export function projectRef(value) {
  const match = /^https:\/\/([a-z0-9]{20})\.supabase\.co\/?$/.exec(value)
  if (!match) throw new Error('Use the hosted Supabase project URL')
  return match[1]
}

function storageClient(prefix) {
  const url = required(`${prefix}_SUPABASE_URL`)
  const ref = projectRef(url)
  const client = createClient(url, required(`${prefix}_SUPABASE_KEY`), {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  })
  return { ref, storage: client.storage }
}

async function checksum(file) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest('hex')
}

export async function referencedHandouts(lines) {
  const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
  const paths = new Set()
  let columns
  let complete = false
  for await (const line of lines) {
    if (!columns) {
      const header = /^COPY (?:"public"|public)\.(?:"lessons"|lessons) \(([^()]+)\) FROM stdin;$/.exec(line)
      if (!header) continue
      columns = header[1].split(',').map(name => name.trim().replace(/^"|"$/g, ''))
      if (!['id', 'course_id', 'has_handout'].every(name => columns.includes(name))) {
        throw new Error('The lessons data is missing handout reference columns')
      }
      continue
    }
    if (line === '\\.') {
      complete = true
      break
    }
    const fields = line.split('\t')
    const value = column => fields[columns.indexOf(column)]
    if (fields.length !== columns.length || !['t', 'f'].includes(value('has_handout'))) {
      throw new Error('A lesson row in the database dump is malformed')
    }
    if (value('has_handout') === 'f') continue
    const version = value('handout_version') ?? '\\N'
    const lesson = value('id')
    const course = value('course_id')
    if (!uuid.test(course) || !uuid.test(lesson) || (version !== '\\N' && !uuid.test(version))) {
      throw new Error('A lesson in the database dump has an invalid handout reference')
    }
    paths.add(course + '/' + lesson + '/' + (version === '\\N' ? 'handout' : version) + '.pdf')
  }
  if (!complete) throw new Error('Could not read the complete public.lessons data from the database dump')
  return paths
}

async function dumpReferences(file, table, read) {
  const dump = spawn('pg_restore', ['--exit-on-error', '--data-only', '--schema=public', '--table=' + table, '--file=-', file],
    { stdio: ['ignore', 'pipe', 'ignore'] })
  const finished = once(dump, 'close').then(([code]) => {
    if (code !== 0) throw new Error('pg_restore could not read archived references')
  })
  const lines = createInterface({ input: dump.stdout, crlfDelay: Infinity })
  try {
    const [paths] = await Promise.all([read(lines), finished])
    return paths
  } finally {
    lines.close()
    if (dump.exitCode === null) dump.kill()
  }
}

function checked({ data, error }, action) {
  if (error) throw new Error(`Supabase Storage could not ${action}`)
  return data
}

async function* storageObjects(bucket, prefix = '') {
  for (let offset = 0; ; offset += 100) {
    const page = checked(await bucket.list(prefix, { limit: 100, offset, sortBy: { column: 'name', order: 'asc' } }), 'list objects')
    for (const item of page) {
      const key = prefix ? `${prefix}/${item.name}` : item.name
      if (item.id) yield { key, contentType: item.metadata?.mimetype }
      else yield* storageObjects(bucket, key)
    }
    if (page.length < 100) return
  }
}

function databaseMatches(ref) {
  return process.env.PGHOST === `db.${ref}.supabase.co` && process.env.PGUSER === 'postgres' ||
    /^[a-z0-9.-]+\.pooler\.supabase\.com$/.test(process.env.PGHOST ?? '') && process.env.PGUSER === `postgres.${ref}`
}

async function exportStorage(directory) {
  const { ref, storage } = storageClient('BACKUP')
  if (!databaseMatches(ref)) throw new Error('Source database and Storage must point to the same project')
  const buckets = checked(await storage.listBuckets(), 'list buckets').filter(bucket => bucket.id !== 'quiz-imports' && (!bucket.public || ['platform-media', 'course-media'].includes(bucket.id)))
  await mkdir(join(directory, 'objects'))
  const manifest = { format: 1, source: ref, commit: process.env.GITHUB_SHA, buckets: [], objects: [] }
  for (const bucket of buckets) {
    manifest.buckets.push({ id: bucket.id, public: bucket.public, fileSizeLimit: bucket.file_size_limit, allowedMimeTypes: bucket.allowed_mime_types })
    const store = storage.from(bucket.id)
    for await (const object of storageObjects(store)) {
      const file = String(manifest.objects.length)
      const content = checked(await store.download(object.key), 'download an object')
      const bytes = Buffer.from(await content.arrayBuffer())
      await writeFile(join(directory, 'objects', file), bytes, { flag: 'wx' })
      manifest.objects.push({ bucket: bucket.id, key: object.key, file, sha256: createHash('sha256').update(bytes).digest('hex'),
        contentType: object.contentType || content.type || 'application/octet-stream' })
    }
  }
  await writeFile(join(directory, 'storage.json'), JSON.stringify(manifest), { flag: 'wx' })
  console.log(`Archived ${manifest.objects.length} Storage objects.`)
}

export async function validateArchiveFiles(directory, manifest, handouts) {
  if (manifest.format !== 1 || !Array.isArray(manifest.buckets) || !Array.isArray(manifest.objects)) {
    throw new Error('Invalid Storage archive manifest')
  }
  const buckets = new Set(manifest.buckets.map(bucket => bucket.id))
  const archived = new Set()
  for (const [index, entry] of manifest.objects.entries()) {
    const path = entry.bucket + '/' + entry.key
    if (entry.file !== String(index) || !buckets.has(entry.bucket) || typeof entry.key !== 'string'
      || archived.has(path) || await checksum(join(directory, 'objects', entry.file)) !== entry.sha256) {
      throw new Error('An archive object failed checksum validation')
    }
    archived.add(path)
  }
  for (const handout of handouts) {
    if (!archived.has('course-handouts/' + handout)) {
      throw new Error('Database dump references a handout missing from the archive: ' + handout)
    }
  }
}

export async function referencedPlatformImages(lines) {
  let columns, images
  for await (const line of lines) {
    if (line.startsWith('COPY public.platform_settings (')) {
      columns = line.slice(line.indexOf('(') + 1, line.indexOf(')')).split(', ')
    } else if (columns && line === '\\.' && images) {
      return images
    } else if (columns) {
      const row = line.split('\t')
      images = ['logo_path', 'dark_logo_path', 'qr_path'].map(key => row[columns.indexOf(key)]).filter(path => path !== '\\N')
      if (row.length !== columns.length || images.includes(undefined)) break
    }
  }
  if (columns) throw new Error('Incomplete platform settings in archive')
  return [] // Pre-settings archives have no platform table.
}

async function verifyArchive(directory, manifest) {
  const file = join(directory, 'database.dump')
  await validateArchiveFiles(directory, manifest, await dumpReferences(file, 'lessons', referencedHandouts))
  const paths = await dumpReferences(file, 'platform_settings', referencedPlatformImages)
  const images = new Set(manifest.objects.filter(row => row.bucket === 'platform-media').map(row => row.key))
  if (paths.some(path => !images.has(path))) throw new Error('Database dump references missing platform media')
}

async function verifyRestore(directory) {
  const manifest = JSON.parse(await readFile(join(directory, 'storage.json'), 'utf8'))
  const target = projectRef(required('RESTORE_SUPABASE_URL'))
  if (manifest.source === target || !databaseMatches(target)) {
    throw new Error('Supply a separate Supabase project and its matching database connection')
  }
  await verifyArchive(directory, manifest)
  return manifest
}

async function restoreStorage(directory) {
  const manifest = await verifyRestore(directory)
  const { storage } = storageClient('RESTORE')
  const existing = checked(await storage.listBuckets(), 'read target buckets')
  for (const bucket of manifest.buckets) {
    const target = existing.find(item => item.id === bucket.id)
    const isPublic = ['platform-media', 'course-media'].includes(bucket.id) && bucket.public === true
    if (Boolean(bucket.public) !== isPublic || (target && target.public !== isPublic)) {
      throw new Error('The destination bucket visibility is unsafe')
    }
    if (!target) checked(await storage.createBucket(bucket.id, { public: isPublic, fileSizeLimit: bucket.fileSizeLimit ?? undefined,
      allowedMimeTypes: bucket.allowedMimeTypes ?? undefined }), 'create a Storage bucket')
  }
  for (const entry of manifest.objects) {
    const store = storage.from(entry.bucket)
    const file = await openAsBlob(join(directory, 'objects', entry.file))
    checked(await store.upload(entry.key, file, { upsert: false, contentType: entry.contentType }), 'restore a Storage object')
    const uploaded = checked(await store.download(entry.key), 'verify a restored Storage object')
    if (createHash('sha256').update(Buffer.from(await uploaded.arrayBuffer())).digest('hex') !== entry.sha256) {
      throw new Error('A restored Storage object failed checksum validation')
    }
  }
  console.log(`Restored and verified ${manifest.objects.length} Storage objects.`)
}

export function ownerOnly(permissions, owner) {
  return Array.isArray(permissions) && permissions.length === 1 && permissions[0].type === 'user' &&
    permissions[0].role === 'owner' && permissions[0].emailAddress?.toLowerCase() === owner.toLowerCase()
}

async function uploadDrive(file) {
  const folder = required('BACKUP_DRIVE_FOLDER')
  const owner = required('BACKUP_DRIVE_OWNER')
  const name = basename(file)
  if (!/^[A-Za-z0-9_-]+$/.test(folder) || !/^worxana-\d{4}-\d{2}-\d{2}\.tar\.gz\.age$/.test(name)) {
    throw new Error('Invalid backup folder or archive name')
  }
  const token = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', body: new URLSearchParams({
    client_id: required('BACKUP_GOOGLE_CLIENT_ID'), client_secret: required('BACKUP_GOOGLE_CLIENT_SECRET'),
    refresh_token: required('BACKUP_GOOGLE_REFRESH_TOKEN'), grant_type: 'refresh_token',
  }) })
  if (!token.ok) throw new Error(`Google refused the owner OAuth token (${token.status})`)
  const authorization = `Bearer ${(await token.json()).access_token}`
  const drive = 'https://www.googleapis.com/drive/v3/'
  const headers = { authorization }
  async function google(url, options) {
    const response = await fetch(url, { ...options, redirect: 'error', headers: { ...headers, ...options?.headers } })
    if (!response.ok) throw new Error(`Google Drive request failed (${response.status})`)
    return response
  }
  async function assertPrivate(id) {
    const url = `${drive}files/${id}/permissions?fields=nextPageToken,permissions(type,role,emailAddress)`
    const listing = await (await google(url)).json()
    if (listing.nextPageToken || !ownerOnly(listing.permissions, owner)) throw new Error('The Drive folder or archive is shared')
  }
  await assertPrivate(folder)
  const params = new URLSearchParams({ q: `'${folder}' in parents and name = '${name}' and trashed = false`, fields: 'files(id,md5Checksum)', pageSize: '2' })
  const { files } = await (await google(`${drive}files?${params}`)).json()
  if (files?.length === 1 && files[0].md5Checksum) {
    await assertPrivate(files[0].id)
    console.log('An encrypted backup for today already exists in the owner-only folder.')
    return
  }
  if (files?.length) throw new Error('Check the existing Drive backup before continuing')

  const { size } = await stat(file)
  const init = await google('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,md5Checksum,size', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-upload-content-type': 'application/octet-stream', 'x-upload-content-length': String(size) },
    body: JSON.stringify({ name, parents: [folder] }),
  })
  const location = new URL(init.headers.get('location'))
  if (location.origin !== 'https://www.googleapis.com') throw new Error('Google returned an unexpected upload endpoint')
  const result = await (await google(location, { method: 'PUT', body: await openAsBlob(file),
    headers: { 'content-type': 'application/octet-stream', 'content-length': String(size) } })).json()
  const hash = createHash('md5')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  if (!result.id || result.md5Checksum !== hash.digest('hex') || Number(result.size) !== size) throw new Error('Drive upload could not be verified')
  await assertPrivate(result.id)
  console.log(`Verified encrypted backup ${name} in the owner-only Drive folder.`)
}

async function main() {
  const [command, input] = process.argv.slice(2)
  if (!input) throw new Error('Supply an archive path or a staging directory')
  if (command === 'export') await exportStorage(input)
  else if (command === 'verify-archive') await verifyArchive(input, JSON.parse(await readFile(join(input, 'storage.json'), 'utf8')))
  else if (command === 'upload') await uploadDrive(input)
  else if (command === 'verify-restore') await verifyRestore(input)
  else if (command === 'restore') await restoreStorage(input)
  else throw new Error('Unknown backup command')
}

if (process.argv[1] && basename(process.argv[1]) === 'backup-archive.mjs') main().catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
