import { createServer, request as forward } from 'node:http'
import { once } from 'node:events'

// Sits between the app and the local Supabase stack. It passes everything through and
// replaces only the staff waiting counts, so every state can be shown without changing data.
// fake(url, request) may answer any other call with { status, body }; returning nothing passes the call through.
// counts: { payments, cancellations, answers, results, certificates, drive }, a number or 'fail'. null = real counts.
const queueOf = url => {
  if (url.pathname === '/rest/v1/course_orders') return url.searchParams.has('cancellation_requested_at') ? 'cancellations' : 'payments'
  return { '/rest/v1/rpc/staff_grading_queue': 'answers', '/rest/v1/certificate_requests': 'certificates', '/rest/v1/course_quizzes': 'results',
    '/rest/v1/rpc/drive_sharing_to_remove': 'drive' }[url.pathname]
}

export async function startWaitingProxy(target = 'http://127.0.0.1:54321') {
  const proxy = { counts: null, fake: null }
  const server = createServer((request, response) => {
    const url = new URL(request.url, target)
    const count = request.method === 'HEAD' && proxy.counts ? proxy.counts[queueOf(url)] : undefined
    if (count === 'fail') return response.writeHead(500).end()
    if (count !== undefined) return response.writeHead(200, { 'Content-Range': count ? `0-${count - 1}/${count}` : '*/0' }).end()
    const fake = proxy.fake?.(url, request)
    if (fake) return response.writeHead(fake.status ?? 200, { 'Content-Type': 'application/json', 'Content-Range': '0-0/*' }).end(JSON.stringify(fake.body))
    const upstream = forward(url, { method: request.method, headers: { ...request.headers, host: url.host } }, reply => {
      response.writeHead(reply.statusCode, reply.headers)
      reply.pipe(response)
    })
    upstream.on('error', () => response.headersSent ? response.destroy() : response.writeHead(502).end())
    request.pipe(upstream)
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  proxy.url = 'http://127.0.0.1:' + server.address().port
  proxy.close = () => { server.closeAllConnections(); server.close() }
  return proxy
}
