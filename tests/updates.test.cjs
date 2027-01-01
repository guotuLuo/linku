const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { generateKeyPairSync, sign, createHash } = require('node:crypto')
const { setTimeout: delay } = require('node:timers/promises')
const {
  releases,
  feedUrl,
  verifyRelease,
  newer,
  readFeed,
  checkPackage,
  downloadRelease,
} = require('../build/host/update-feed')
const { createUpdates } = require('../build/host/updates')
const { privateKey, publicKey } = generateKeyPairSync('ed25519')
const key = Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url').toString('base64')
const target = 'win-x64'
const data = Buffer.from('synthetic update')
const asset = { size: data.length, sha256: createHash('sha256').update(data).digest('hex') }

function envelope(fields = {}) {
  const payload = Buffer.from(
    JSON.stringify({
      version: '1.10.1',
      schema: 1,
      app: 'guotuLuo/linku',
      notes: ['可直接续聊'],
      assets: { [target]: asset, 'mac-arm64': asset, 'ios-source': asset },
      ...fields,
    })
  )
  return JSON.stringify({
    payload: payload.toString('base64'),
    signature: sign(null, payload, privateKey).toString('base64'),
  })
}
const valid = envelope()
const latest = verifyRelease(valid, target, key)
const uri = releases + '/download/v1.10.1/' + latest.name
function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bb-update-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }))
  return dir
}

test('the signed feed pins the publisher, product, platform, size, version and digest', () => {
  assert.equal(latest.name, 'linku-1.10.1-win-x64.zip')
  assert.deepEqual(latest.notes, ['可直接续聊'])
  assert.equal(verifyRelease(valid, 'mac-arm64', key).name, 'linku-1.10.1-mac-arm64.zip')
  assert.throws(() => verifyRelease(valid, 'mac-x64', key), /设备/)
  assert.throws(() => verifyRelease(valid, target), /验证/)
  assert.ok(
    fs
      .readFileSync('ios/linku/SoftwareUpdate.swift', 'utf8')
      .includes(require('../host/update-key.json').ed25519)
  )
  const forged = JSON.parse(valid)
  forged.payload = JSON.parse(envelope({ version: '2.0.0' })).payload
  for (const bad of [
    'not json',
    JSON.stringify(forged),
    valid.repeat(200),
    envelope({ app: 'other' }),
    envelope({ schema: 2 }),
    envelope({ notes: [{}] }),
    envelope({ version: '2.0.0-rc.1' }),
    envelope({ version: '../x' }),
    envelope({ assets: { [target]: { ...asset, size: 536870913 } } }),
    envelope({ assets: { [target]: { ...asset, sha256: 'oops' } } }),
  ])
    assert.throws(() => verifyRelease(bad, target, key), /验证/)
  assert.ok(newer('1.10.1', '1.9.15'))
  assert.ok(newer('2.0.0', '1.9.15'))
  assert.ok(newer('1.0.1', '1.0.0'))
  for (const bad of ['0.10.1', '1.10.1', '1.10.01', '1.11', '2.0.0-beta.3'])
    assert.equal(newer(bad, '1.10.1'), false)
})

test('update transport rejects unexpected final hosts, non-200 replies and oversized manifests', async () => {
  const signal = new AbortController().signal
  const fetch = async (url, init) => {
    assert.equal(url, feedUrl)
    assert.equal(init.credentials, 'omit')
    assert.equal(init.referrerPolicy, 'no-referrer')
    return new Response(valid)
  }
  assert.equal(await readFeed(fetch, signal), valid)
  await assert.rejects(
    readFeed(async () => new Response('x'.repeat(32769)), signal),
    /验证/
  )
  await assert.rejects(
    readFeed(async () => new Response('error', { status: 404 }), signal),
    /签名/
  )
  for (const url of ['https://other.example/', 'http://github.com/', 'https://github.com:9443/']) {
    const response = Object.defineProperty(new Response(valid), 'url', { value: url })
    await assert.rejects(
      readFeed(async () => response, signal),
      /地址/
    )
  }
})

test('streaming downloads check byte counts and hashes, respect cancellation, and leave existing files intact', async (t) => {
  const dir = temp(t),
    file = path.join(dir, latest.name)
  const ctrl = new AbortController()
  const progress = []
  const get = (bytes) =>
    downloadRelease(
      async (url) => {
        assert.equal(url, uri)
        return new Response(bytes)
      },
      latest,
      file,
      ctrl.signal,
      (n) => progress.push(n)
    )
  for (const bad of [data.subarray(1), Buffer.alloc(data.length), Buffer.alloc(data.length + 1)]) {
    await assert.rejects(get(bad), /SHA-256/)
    assert.equal(fs.existsSync(file), false)
  }
  await get(data)
  assert.equal(progress.at(-1), asset.size)
  await checkPackage(file, latest)
  await assert.rejects(get(data), /EEXIST/)
  assert.deepEqual(fs.readFileSync(file), data)
  fs.unlinkSync(file)
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(data.subarray(1))
    },
  })
  await assert.rejects(
    downloadRelease(
      async () => new Response(stream),
      latest,
      file,
      ctrl.signal,
      () => ctrl.abort()
    ),
    { name: 'AbortError' }
  )
  assert.equal(fs.existsSync(file), false)
})

function fixture(t, extra = {}) {
  const events = [],
    calls = [],
    installations = [],
    links = []
  let quits = 0
  const env = {
    fetch: async (url) => {
      calls.push(url)
      if (url === feedUrl) return new Response(valid)
      assert.equal(url, uri)
      return new Response(data)
    },
    version: '1.9.2',
    target,
    cache: temp(t),
    changed: (s) => events.push(s),
    onExit: true,
    blocked: () => undefined,
    install: async (file, r, guard, restart) => {
      await checkPackage(file, r)
      guard()
      installations.push(restart)
    },
    release: async (url) => links.push(url),
    quit: () => quits++,
    ...extra,
  }
  const instance = createUpdates(env, key)
  t.after(() => instance.close())
  async function wait(phase, condition = () => true) {
    for (let i = 0; i < 250; i++) {
      const s = await instance.send('state')
      if (s.phase === phase && condition(s)) return s
      await delay(10)
    }
    assert.fail({ message: 'waiting for ' + phase + ' / ' + JSON.stringify(events.at(-1)) })
  }
  return { ...instance, env, wait, events, calls, links, installations, quits: () => quits }
}

test('automatic mode saves a verified update and only applies it on a clean exit', async (t) => {
  const u = fixture(t)
  await u.start()
  await Promise.all([u.send('check'), u.send('check')])
  await u.wait('ready')
  assert.deepEqual(u.calls, [feedUrl, uri])
  assert.equal(u.events.filter((s) => s.phase === 'checking').length, 1)
  assert.ok(u.events.some((s) => s.phase === 'verifying'))
  assert.deepEqual(u.installations, [])
  u.env.blocked = () => '还有草稿'
  assert.equal(u.onExit(), undefined)
  assert.equal((await u.send('restart')).blocked, '还有草稿')
  assert.equal(u.quits(), 0)
  u.close()
  const restored = fixture(t, { cache: u.env.cache })
  await restored.start()
  await restored.wait('ready')
  assert.deepEqual(restored.calls, [])
  await restored.onExit()
  assert.deepEqual(restored.installations, [false])
  assert.equal(restored.quits(), 0)
  const current = fixture(t, { version: latest.version, cache: u.env.cache })
  await current.start()
  assert.equal(fs.existsSync(path.join(u.env.cache, latest.name)), false)
  assert.equal(fs.existsSync(path.join(u.env.cache, 'release.json')), false)
  await current.send('check')
  await current.wait('current')
  assert.deepEqual(current.calls, [feedUrl])
})

test('notify and manual modes never install on quit and an explicit restart installs exactly once', async (t) => {
  const u = fixture(t)
  await u.start()
  await u.send('mode', 'notify')
  await u.send('check')
  await u.wait('available')
  assert.deepEqual(u.calls, [feedUrl])
  await u.send('release')
  assert.deepEqual(u.links, [releases + '/tag/v1.10.1'])
  await u.send('download')
  await u.wait('ready')
  assert.equal(u.onExit(), undefined)
  await u.send('mode', 'manual')
  u.close()
  const restored = fixture(t, { cache: u.env.cache })
  await restored.start()
  assert.equal((await restored.wait('ready')).mode, 'manual')
  assert.equal(restored.onExit(), undefined)
  await Promise.all([restored.send('restart'), restored.send('restart')])
  for (let i = 0; i < 80 && !restored.quits(); i++) await delay(10)
  assert.deepEqual(restored.installations, [true])
  assert.equal(restored.quits(), 1)
  assert.deepEqual(restored.calls, [])
})

test('a newly queued task aborts a staged installation before any launch target changes', async (t) => {
  const u = fixture(t, {
    install: async (_file, _r, guard) => {
      u.env.blocked = () => '有新任务'
      guard()
      assert.fail('switched while busy')
    },
  })
  await u.start()
  await u.send('check')
  await u.wait('ready')
  await u.send('restart')
  await u.wait('ready', (s) => s.blocked === '有新任务')
  assert.equal(u.quits(), 0)
})

test('tampered cached downloads and manifests never install, even after a trusted check', async (t) => {
  for (const name of [latest.name, 'release.json']) {
    const u = fixture(t)
    await u.start()
    await u.send('check')
    await u.wait('ready')
    const file = path.join(u.env.cache, name)
    fs.writeFileSync(file, Buffer.alloc(fs.statSync(file).size))
    await u.onExit()
    await u.wait('available', (s) => !!s.error)
    assert.equal(u.quits(), 0)
    assert.deepEqual(u.installations, [])
  }
})

test('cancelling suppresses repeated downloads for the same version across restarts', async (t) => {
  const u = fixture(t, {
    fetch: async (url, { signal }) =>
      url === feedUrl
        ? new Response(valid)
        : new Promise((_resolve, reject) =>
            signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
          ),
  })
  await u.start()
  await u.send('check')
  await u.wait('downloading')
  await u.send('cancel')
  await u.wait('available', (s) => !s.error)
  u.close()
  const next = fixture(t, { cache: u.env.cache, onExit: false })
  await next.start()
  await next.send('check')
  await next.wait('available', (s) => !!s.checked)
  assert.deepEqual(next.calls, [feedUrl])
  await next.send('download')
  await next.wait('ready')
  assert.equal(next.onExit(), undefined)
})

test('a stale or replaced release cannot evict the last trusted update', async (t) => {
  const u = fixture(t)
  await u.start()
  await u.send('check')
  await u.wait('ready')
  for (const manifest of [
    envelope({ version: '1.9.8' }),
    envelope({ assets: { [target]: { ...asset, sha256: 'b'.repeat(64) } } }),
  ]) {
    u.env.fetch = async () => new Response(manifest)
    await u.send('check')
    const last = await u.wait('ready', (s) => s.error?.includes('不一致'))
    assert.equal(last.latest, latest.version)
  }
  await u.onExit()
  assert.deepEqual(u.installations, [false])
})

test('a mounted Mac copy can check or reveal its actual app but cannot silently install', async (t) => {
  let reveals = 0
  const u = fixture(t, {
    target: 'mac-arm64',
    needsInstall: true, onExit: false, location: '/Volumes/linku/linku.app',
    reveal() { reveals++ },
  })
  await u.start()
  await u.send('check')
  const state = await u.wait('available')
  assert.equal(state.needsInstall, true)
  assert.equal(state.location, '/Volumes/linku/linku.app')
  await u.send('reveal')
  assert.equal(reveals, 1)
  await u.send('download')
  await u.send('restart')
  assert.equal(u.onExit(), undefined)
  assert.deepEqual(u.calls, [feedUrl])
  assert.deepEqual(u.installations, [])
  assert.equal(u.quits(), 0)
})
