// One personal desktop, no account database or message queue. Only proxy this
// loopback service from the dedicated HTTPS origin, never the desktop API.
import http from 'node:http'
import { createHash, timingSafeEqual, randomUUID } from 'node:crypto'
import { WebSocketServer, WebSocket } from 'ws'

const MAX_REQUEST = 80 * 1024
const MAX_REPLY = 2 * 1024 * 1024
const packet = /^[A-Za-z0-9_-]{38,}$/
const device = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/
function decode(s) {
  try {
    return JSON.parse(s)
  } catch {
    return null
  }
}
export function startRelay({ digest, origin, port = 0, timeout = 25000, heartbeat = 20000 }) {
  if (!/^[a-f0-9]{64}$/.test(digest)) throw Error('Invalid desktop token digest')
  if (new URL(origin).origin !== origin) throw Error('Invalid relay origin')
  const key = Buffer.from(digest, 'hex')
  const sockets = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_REPLY,
    maxFragments: 256,
    maxBufferedChunks: 4096,
    closeTimeout: 3000,
    perMessageDeflate: false,
  })
  let desktop,
    alive = false
  const pending = new Map()
  function finish(request, status, box) {
    const target = pending.get(request)
    if (!target) return
    clearTimeout(target.timer)
    pending.delete(request)
    if (target.res.destroyed || target.res.writableEnded) return
    target.res.writeHead(status)
    target.res.end(box ? JSON.stringify({ box }) : '{}')
  }
  function offline() {
    desktop = undefined
    for (const id of pending.keys()) finish(id, 503)
  }
  const server = http.createServer(
    { requestTimeout: 10000, headersTimeout: 8000, maxHeaderSize: 4096, connectionsCheckingInterval: 2000 },
    (req, res) => {
      res.setHeader('content-type', 'application/json')
      res.setHeader('cache-control', 'no-store')
      res.setHeader('x-content-type-options', 'nosniff')
      const fail = (status) => {
        res.writeHead(status)
        res.end('{}')
      }
      if (req.method === 'GET' && req.url === '/healthz') return fail(200)
      if (req.method !== 'POST' || req.url !== '/v1/phone') return fail(404)
      if (req.headers.origin && req.headers.origin !== origin) return fail(403)
      if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) return fail(415)
      if (Number(req.headers['content-length']) > MAX_REQUEST) return fail(413)
      let size = 0
      const chunks = []
      req.on('error', () => res.destroy())
      req.on('data', (bytes) => {
        size += bytes.length
        if (size <= MAX_REQUEST) chunks.push(bytes)
        else if (!res.headersSent) fail(413)
      })
      req.on('end', () => {
        if (res.headersSent) return
        const data = decode(Buffer.concat(chunks).toString())
        if (
          typeof data?.id !== 'string' ||
          !device.test(data.id) ||
          Object.keys(data).length !== 2 ||
          typeof data.box !== 'string' ||
          !packet.test(data.box)
        )
          return fail(400)
        if (desktop?.readyState !== WebSocket.OPEN) return fail(503)
        if (pending.size >= 24 || desktop.bufferedAmount > 256 * 1024) return fail(429)
        const request = randomUUID()
        pending.set(request, { res, timer: setTimeout(() => finish(request, 504), timeout) })
        res.on('close', () => {
          clearTimeout(pending.get(request)?.timer)
          pending.delete(request)
        })
        desktop.send(JSON.stringify({ request, id: data.id, box: data.box }), (err) => {
          if (err) finish(request, 503)
        })
      })
    }
  )
  server.maxConnections = 64
  server.keepAliveTimeout = 5000
  server.setTimeout(35000)
  server.on('upgrade', (req, socket, head) => {
    if (
      req.url !== '/v1/desktop' ||
      req.headers.origin ||
      req.headers['sec-websocket-protocol'] ||
      sockets.clients.size >= 8
    )
      return socket.destroy()
    sockets.handleUpgrade(req, socket, head, (ws) => {
      const authTimeout = setTimeout(() => ws.terminate(), 7000)
      ws.on('error', () => ws.terminate())
      ws.once('close', () => {
        clearTimeout(authTimeout)
        if (desktop === ws) offline()
      })
      ws.on('pong', () => {
        if (ws === desktop) alive = true
      })
      ws.on('message', (data, binary) => {
        if (ws.readyState !== WebSocket.OPEN || binary || (desktop !== ws && data.length > 128))
          return ws.terminate()
        const msg = decode(data.toString())
        if (!msg) return ws.terminate()
        if (ws !== desktop) {
          if (
            typeof msg.token !== 'string' ||
            !/^[A-Za-z0-9_-]{43}$/.test(msg.token) ||
            Object.keys(msg).length !== 1 ||
            !timingSafeEqual(key, createHash('sha256').update(msg.token).digest())
          )
            return ws.close(4003, 'Refused')
          if (desktop && desktop !== ws) return ws.close(4009, 'Already online')
          clearTimeout(authTimeout)
          desktop = ws
          alive = true
          ws.send('{"ready":true}')
          return
        }
        if (msg.ping === true) return ws.send('{"pong":true}')
        if (typeof msg.request !== 'string' || !pending.has(msg.request)) return
        if (typeof msg.box !== 'string' || !packet.test(msg.box) || Object.keys(msg).length !== 2)
          return finish(msg.request, 401)
        finish(msg.request, 200, msg.box)
      })
    })
  })
  const timer = setInterval(() => {
    if (!desktop) return
    if (!alive) return desktop.terminate()
    alive = false
    desktop.ping()
  }, heartbeat)
  timer.unref()
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', () => {
      resolve({
        port: server.address().port,
        close: () =>
          new Promise((done) => {
            clearInterval(timer)
            offline()
            for (const client of sockets.clients) client.terminate()
            sockets.close()
            server.close(done)
            server.closeAllConnections()
          }),
      })
    })
  })
}
