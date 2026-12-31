const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const http = require('node:http')
const { catalog } = require('../build/host/catalog')
const { readDirectory } = require('../build/host/codex-directory')
const { start } = require('../build/host/server')

const write = (dir, file, data) =>
  fs.writeFileSync(path.join(dir, file), typeof data === 'string' ? data : JSON.stringify(data))
function home(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'linku-catalog-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}
const provider = (value) => ({
  model_provider: 'demo',
  model_providers: { demo: { base_url: 'https://gateway.example/v1/', ...value } },
})
function directory(t, text, fetcher, extra = {}) {
  const dir = home(t)
  write(dir, 'config.toml', text)
  const service = catalog(
    { Codex: { exe: process.execPath, env: extra } },
    [{ id: 'local', name: 'local', dir }],
    fetcher
  )
  return { dir, service }
}

test('Codex catalog: resolve API keys within the selected profile, paginate and isolate accounts', async (t) => {
  const calls = []
  const fixture = async (endpoint, options) => {
    const u = new URL(endpoint)
    assert.equal(options.redirect, 'error')
    assert.equal(options.credentials, 'omit')
    assert.equal(options.method, 'GET')
    assert.equal(options.headers.get('x-mode'), 'custom')
    assert.equal(options.headers.get('x-env'), 'from-dotenv')
    assert.equal(u.searchParams.get('version'), '1')
    const alt = options.headers.get('authorization') === 'Bearer alternate-only'
    if (!alt) assert.equal(options.headers.get('authorization'), 'Bearer this-account-only')
    assert.equal(u.origin, 'https://gateway.example')
    calls.push(u.pathname)
    if (alt) return Response.json({ data: [{ id: 'isolated' }] })
    if (u.searchParams.has('after')) {
      assert.equal(u.searchParams.get('after'), 'first')
      return Response.json({
        data: [
          { id: 'first' },
          { id: 'team/large:2' },
          { id: 'bad id' },
          { id: 'skip', hidden: true },
          { slug: 'old', visibility: 'hide' },
          null,
        ],
      })
    }
    return Response.json({
      data: [
        {
          id: 'first',
          extra: 'do-not-return',
          context_window: 200000,
          supported_reasoning_levels: [{ effort: 'high' }],
        },
      ],
      has_more: true,
      last_id: 'first',
    })
  }
  const { dir, service } = directory(
    t,
    [
      'model="codex-sol"',
      'model_provider="demo"',
      '[model_providers.demo]',
      'base_url="https://gateway.example/v1"',
      'requires_openai_auth=true',
      'query_params={version="1"}',
      'http_headers={X-Mode="custom"}',
      'env_http_headers={X-Env="DEMO_ENV"}',
    ].join('\n'),
    fixture
  )
  write(dir, 'models_cache.json', { models: [{ slug: 'other-account' }] })
  write(dir, 'auth.json', { auth_mode: 'apikey', OPENAI_API_KEY: 'this-account-only' })
  write(dir, '.env', 'DEMO_ENV="from-dotenv"\nALTERNATE=alternate-only')
  write(
    dir,
    'work.config.toml',
    [
      'model="work"',
      'model_provider="another"',
      '[model_providers.another]',
      'base_url="https://gateway.example/api"',
      'env_key="ALTERNATE"',
      'query_params={version="1"}',
      'http_headers={X-Mode="custom"}',
      'env_http_headers={X-Env="DEMO_ENV"}',
    ].join('\n')
  )
  const rows = (await service.list('Codex')).filter((r) => r.id.startsWith('local'))
  assert.deepEqual(
    rows.map((r) => r.models.map((m) => m.id)),
    [['codex-sol'], ['work']]
  )
  assert.equal(calls.length, 0)
  const [row, same] = await Promise.all([service.refresh('local'), service.refresh('local')])
  assert.equal(row.directory, 'api')
  assert.equal(row.base, 'codex-sol')
  assert.deepEqual(row, same)
  assert.deepEqual(
    row.models.map((m) => m.id),
    ['first', 'team/large:2']
  )
  assert.deepEqual(row.models[0].efforts, ['high'])
  assert.equal(row.models[0].window, 200000)
  assert.ok(!JSON.stringify(row).includes(dir))
  assert.doesNotMatch(
    JSON.stringify(row),
    /account-only|dot(en)?v|gateway|do-not-return|Authorization|Bearer|http/i
  )
  assert.deepEqual(await service.refresh('local', true), row)
  const second = await service.refresh('local:profile:work')
  assert.deepEqual(
    second.models.map((r) => r.id),
    ['isolated']
  )
  assert.deepEqual(calls, ['/v1/models', '/v1/models', '/api/models'])
  const selected = await service.select('Codex', 'local:profile:work', 'isolated')
  assert.equal(selected.model, 'isolated')
  assert.equal(selected.provider, 'another')
  assert.equal(selected.profile, 'work')
  assert.deepEqual((await service.refresh('local', true)).models, row.models)
})

test('Codex catalog: explicit local file wins over unrelated caches and profile targets', async (t) => {
  const { dir, service } = directory(
    t,
    'model="art"\nmodel_catalog_json="my.json"\nmodel_provider="alt"\n[model_providers.alt]\nbase_url="https://gateway.example/"',
    async () => assert.fail('offline catalog')
  )
  write(dir, 'models_cache.json', { models: [{ slug: 'unrelated' }] })
  write(dir, 'my.json', {
    models: [
      { slug: 'pinned', input_modalities: ['image'] },
      { slug: 'hidden', hidden: true },
    ],
  })
  write(dir, 'review.config.toml', 'model_catalog_json="review.json"')
  write(dir, 'review.json', { models: [{ slug: 'review' }] })
  const row = await service.refresh('local')
  assert.equal(row.directory, 'file')
  assert.deepEqual(
    row.models.map((x) => x.id),
    ['pinned', 'art']
  )
  assert.equal(row.models[0].image, true)
  assert.deepEqual(
    (await service.refresh('local:profile:review')).models.map((x) => x.id),
    ['review', 'art']
  )
})

test('Codex catalog: never forward ChatGPT credentials, credentials to other origins or a missing env key', async (t) => {
  const dir = home(t)
  write(dir, 'auth.json', {
    auth_mode: 'chatgpt',
    tokens: { access_token: 'secret', refresh_token: 'private' },
  })
  const none = () => assert.fail('must not connect')
  for (const [details, reason] of [
    [{ requires_openai_auth: true }, /登录方式/],
    [{ auth: { command: 'echo' } }, /独立认证/],
    [{ env_key: 'MISSING' }, /env_key/],
    [{ env_key: 'BULLBEAR_API_KEY' }, /env_key/],
    [{ http_headers: { Host: 'target' } }, /请求头/],
    [{ base_url: 'http://untrusted.example/v1' }, /HTTPS/],
    [{ base_url: 'https://user@trusted.example' }, /HTTPS/],
    [{ model_catalog_url: 'https://gateway.example:8080/v2' }, /同源/],
    [{ model_catalog_url: 'https://target.example/v2' }, /同源/],
  ])
    await assert.rejects(readDirectory(provider(details), dir, { BULLBEAR_API_KEY: 'never' }, none), reason)
  const rows = await readDirectory(
    provider({ model_catalog_url: 'https://gateway.example/explicit' }),
    dir,
    { OPENAI_API_KEY: 'not-this-provider' },
    async (url, opts) => {
      assert.equal(url, 'https://gateway.example/explicit')
      assert.ok(!opts.headers.has('authorization'))
      return Response.json({ models: [{ slug: 'model-1' }] })
    }
  )
  assert.equal(rows[0].slug, 'model-1')
})

test('Codex catalog: follow only pages on the configured URL, redact error bodies, bound stalled pagination', async (t) => {
  const dir = home(t)
  const setup = provider({ base_url: 'https://test.example/', experimental_bearer_token: 'example-bearer' })
  for (const [status, reason] of [
    [403, /访问被拒绝/],
    [404, /未开放/],
    [429, /过于频繁/],
    [500, /HTTP 500/],
  ]) {
    await assert.rejects(
      readDirectory(setup, dir, {}, async () => new Response('secret error', { status })),
      (e) => reason.test(e.message) && !e.message.includes('secret')
    )
  }
  const paths = []
  const found = await readDirectory(setup, dir, {}, async (url, opt) => {
    paths.push(new URL(url).pathname)
    assert.equal(opt.headers.get('authorization'), 'Bearer example-bearer')
    return paths.length === 1 ? new Response(null, { status: 404 }) : Response.json(['ok'])
  })
  assert.deepEqual(paths, ['/models', '/v1/models'])
  assert.equal(found[0].id, 'ok')
  await assert.rejects(
    readDirectory(setup, dir, {}, async () => new Response('<html>oops</html>')),
    /兼容/
  )
  await assert.rejects(
    readDirectory(setup, dir, {}, async () =>
      Response.json({ data: [{ id: 'a' }], last_id: 'a', has_more: true })
    ),
    /分页/
  )
  await assert.rejects(
    readDirectory(setup, dir, {}, async () => new Response(Buffer.alloc(8 * 1024 * 1024 + 1))),
    /过大/
  )
  await assert.rejects(
    readDirectory(setup, dir, {}, async () => {
      throw Error('secret stack')
    }),
    (e) => /网络/.test(e.message) && !e.message.includes('secret')
  )
})

test('Codex discovery: configured loopback gateway supports a key change, fallback and host-only refresh', async (t) => {
  const dir = home(t)
  const calls = []
  const httpServer = http.createServer((req, res) => {
    calls.push(req.headers.authorization)
    if (req.url === '/redirect') return res.writeHead(302, { location: '/never' }).end()
    if (req.headers.authorization === 'Bearer revoked') return res.writeHead(401).end('private-response')
    res.end(JSON.stringify({ data: [{ id: 'base' }, { id: 'from-key' + calls.length }] }))
  })
  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve))
  const addr = 'http://127.0.0.1:' + httpServer.address().port
  const prev = process.env.CODEX_HOME
  process.env.CODEX_HOME = dir
  const svc = await start({
    dir: path.join(dir, 'store'),
    installed: { Codex: { exe: process.execPath }, DSH: null, OpenCode: null },
  })
  t.after(() => {
    svc.close()
    httpServer.close()
    if (prev === undefined) delete process.env.CODEX_HOME
    else process.env.CODEX_HOME = prev
  })
  const request = async (body = {}, token = svc.url.split('#key=')[1]) =>
    fetch(svc.origin + '/api/catalog', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify({ engine: 'Codex', ...body }),
    })
  const config = { openai_base_url: addr + '/v1' }
  write(dir, 'config.toml', 'openai_base_url="' + config.openai_base_url + '"\nmodel="base"')
  write(dir, 'auth.json', { OPENAI_API_KEY: 'key1' })
  assert.equal((await request({ discover: 'default' }, 'anonymous')).ok, false)
  assert.equal((await (await request()).json()).rows[0].models.length, 1)
  assert.deepEqual(calls, [])
  const query = async (refresh = false) => (await request({ discover: 'default', refresh })).json()
  assert.equal((await query()).rows[0].models[1].id, 'from-key1')
  write(dir, 'auth.json', { OPENAI_API_KEY: 'key2' })
  assert.equal((await query()).rows[0].models[1].id, 'from-key2')
  write(dir, 'auth.json', { OPENAI_API_KEY: 'revoked' })
  const response = await query(true)
  assert.match(response.notice, /密钥/)
  assert.doesNotMatch(JSON.stringify(response), /private-response|revoked/)
  assert.equal(response.rows[0].base, 'base')
  await assert.rejects(
    readDirectory(provider({ base_url: addr, model_catalog_url: addr + '/redirect' }), dir, {}),
    /网络/
  )
  assert.deepEqual(calls, ['Bearer key1', 'Bearer key2', 'Bearer revoked', undefined])
})
