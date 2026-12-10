import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import { basename } from 'node:path'
import { ownerOnly } from './backup-archive.mjs'

const [archive, download] = process.argv.slice(2)
const owner = process.env.BACKUP_DRIVE_OWNER
const parent = process.env.BACKUP_DRIVE_FOLDER
const validId = /^[A-Za-z0-9_-]+$/
assert(archive && download && owner && validId.test(parent ?? ''), 'Provide the fixture archive and the staging folder.')

const response = await fetch('https://oauth2.googleapis.com/token', {
  method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
  body: new URLSearchParams({ client_id: process.env.BACKUP_GOOGLE_CLIENT_ID,
    client_secret: process.env.BACKUP_GOOGLE_CLIENT_SECRET, refresh_token: process.env.BACKUP_GOOGLE_REFRESH_TOKEN,
    grant_type: 'refresh_token' }),
})
assert(response.ok, `Drive token request failed (HTTP ${response.status}).`)
const token = (await response.json()).access_token
assert(token, 'Google did not return an access token.')

async function google(path, options = {}) {
  const response = await fetch(new URL(path, 'https://www.googleapis.com/drive/v3/'), {
    ...options, redirect: 'error', signal: AbortSignal.timeout(20000),
    headers: { ...options.headers, Authorization: `Bearer ${token}` },
  })
  assert(response.ok, `Drive request failed (HTTP ${response.status}).`)
  return response
}

async function assertPrivate(id) {
  const listing = await (await google(`files/${id}/permissions?fields=nextPageToken,permissions(type,role,emailAddress)`)).json()
  assert(!listing.nextPageToken && ownerOnly(listing.permissions, owner), 'Drive sharing is broader than the backup owner.')
}

await assertPrivate(parent)
const { id } = await (await google('files?fields=id', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ name: 'Worxana encrypted backup verification fixture', mimeType: 'application/vnd.google-apps.folder', parents: [parent] }),
})).json()
assert(validId.test(id ?? ''), 'Drive did not return a valid fixture folder ID.')
try {
  await assertPrivate(id)
  const result = spawnSync(process.execPath, ['scripts/backup-archive.mjs', 'upload', archive], {
    env: { ...process.env, BACKUP_DRIVE_FOLDER: id }, stdio: ['ignore', 'inherit', 'inherit'],
  })
  assert(result.status === 0, 'The normal archive uploader failed.')
  const query = new URLSearchParams({ q: `'${id}' in parents and trashed = false`, fields: 'files(id,name)', pageSize: '10' })
  const { files } = await (await google(`files?${query}`)).json()
  assert(files.length === 1 && files[0].name === basename(archive) && validId.test(files[0].id), 'The fixture archive could not be identified.')
  await assertPrivate(files[0].id)
  const bytes = Buffer.from(await (await google(`files/${files[0].id}?alt=media`)).arrayBuffer())
  assert(bytes.equals(await readFile(archive)), 'The Drive download differs from the original encrypted archive.')
  await writeFile(download, bytes, { flag: 'wx' })
} finally {
  await google(`files/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ trashed: true }) })
}
