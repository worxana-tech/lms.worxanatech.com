import { spawn } from 'node:child_process'
import { once } from 'node:events'

export async function startNextFixture(env, apps) {
  const child = spawn(process.execPath, [
    'node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', '0',
  ], { env: { ...process.env, ...env, NEXT_TELEMETRY_DISABLED: '1' }, stdio: ['ignore', 'pipe', 'pipe'] })
  apps.push(child)
  return new Promise((resolve, reject) => {
    let output = ''
    const timeout = setTimeout(() => reject(new Error('Next.js did not start. Run npm run build first.\n' + output)), 15000)
    child.once('error', error => {
      clearTimeout(timeout)
      reject(error)
    })
    child.once('exit', code => {
      clearTimeout(timeout)
      reject(new Error(`Next.js stopped (${code}).\n${output}`))
    })
    child.stderr.on('data', chunk => { output += chunk })
    child.stdout.on('data', chunk => {
      output += chunk
      const url = output.match(/Local:\s+(http:\/\/127\.0\.0\.1:\d+)/)?.[1]
      if (url && output.includes('Ready')) {
        clearTimeout(timeout)
        resolve(url)
      }
    })
  })
}
export async function stopNextFixtures(apps) {
  await Promise.all(apps.map(async child => {
    if (child.exitCode !== null || child.signalCode !== null || child.pid === undefined) return
    const ended = once(child, 'exit')
    child.kill()
    await ended
  }))
}
