const { test } = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')
const { listenLocal } = require('../build/host/loopback')

test('browser-facing local servers release an unusable OS port and return a reachable one', async (t) => {
  const server = http.createServer((_, res) => res.end('ready'))
  t.after(() => server.close())
  const real = server.address.bind(server)
  let releases = 0
  server.on('close', () => releases++)
  // Simulate an affected OS without ever opening a fixed or privileged port.
  t.mock.method(server, 'address', () => ({ ...real(), port: 6000 }), { times: 1 })
  const port = await listenLocal(server)
  assert.ok(releases >= 1)
  assert.equal(server.listenerCount('error'), 0)
  assert.equal(real().address, '127.0.0.1')
  assert.equal(real().port, port)
  const res = await fetch('http://127.0.0.1:' + port)
  assert.equal(await res.text(), 'ready')
})

test('an explicit unavailable port neither falls back nor changes ownership', async (t) => {
  const owner = http.createServer()
  const other = http.createServer()
  t.after(() => {
    owner.close()
    other.close()
  })
  await assert.rejects(listenLocal(other, 6667), /指定的本机端口/)
  assert.equal(other.listening, false)
  const port = await listenLocal(owner)
  await assert.rejects(listenLocal(other, port), { code: 'EADDRINUSE' })
  assert.equal(other.listening, false)
  assert.equal(owner.listening, true)
})

test('repeated bad OS assignments stop cleanly', async (t) => {
  const server = http.createServer()
  t.after(() => server.close())
  const initialListeners = server.listeners('listening')
  const address = t.mock.method(server, 'address', () => ({ address: '127.0.0.1', port: 10080 }))
  await assert.rejects(listenLocal(server), /可用的端口/)
  assert.equal(address.mock.callCount(), 5)
  assert.equal(server.listening, false)
  assert.deepEqual(server.listeners('listening'), initialListeners)
  assert.equal(server.listenerCount('error'), 0)
})
