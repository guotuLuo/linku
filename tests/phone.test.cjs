const { test } = require('node:test')
const assert = require('node:assert/strict')
const { createHash, randomUUID } = require('node:crypto')
const os = require('node:os'),
  fs = require('node:fs'),
  path = require('node:path')
const { start } = require('../build/host/server.js')
const { newPhoneKey, phoneKey, openPhone, sealPhone } = require('../build/shared/phone.js')
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(fn, ms = 6500) {
  const end = Date.now() + ms
  do {
    const value = await fn()
    if (value) return value
    await pause(50)
  } while (Date.now() < end)
  throw Error('Condition was not met')
}
const asHash = (token) => createHash('sha256').update(token).digest('hex')
const vault = { encryptString: (s) => Buffer.from('test:' + s), decryptString: (b) => b.toString().slice(5) }
async function setup(t, run = async () => '手机测试完成', extra = {}) {
  const { startRelay } = await import('../relay/server.mjs')
  const token = newPhoneKey()
  const params = { digest: asHash(token), origin: 'https://phone.example', heartbeat: 900 }
  let relay = await startRelay(params)
  const origin = 'http://127.0.0.1:' + relay.port
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'linku-mobile-')))
  const project = path.join(dir, '移动端项目')
  fs.mkdirSync(project)
  const store = path.join(dir, 'workspace')
  const opt = {
    dir: store,
    vault,
    environment: {},
    installed: { Codex: true, DSH: true, OpenCode: true },
    runner: run,
    chooseDirectory: async () => project,
    ...extra,
  }
  let host = await start(opt)
  t.after(async () => {
    host.close()
    if (relay) await relay.close()
    await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 4 })
  })
  async function own(name, body = {}, auth = host.url.split('#key=')[1]) {
    const r = await fetch(host.origin + '/api/' + name, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + auth },
      body: JSON.stringify(body),
    })
    const data = await r.json()
    if (!r.ok) throw Error(r.status + ' ' + data.error)
    return data
  }
  const online = () => until(async () => (await own('state')).phone?.phase === 'online')
  const configure = async () => {
    await own('phone-connect', { action: 'configure', origin, token })
    await online()
  }
  async function post(packet, headers = {}) {
    const r = await fetch(origin + '/v1/phone', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(packet),
    })
    if (!r.ok) throw Error(String(r.status))
    return r.json()
  }
  async function invite(personal = false) {
    const data = await own('phone-invite', { name: '我的 iPhone', personal })
    const [version, host, id, code] = data.code.split('|')
    assert.equal(version, 'linku1')
    assert.equal(host, origin)
    const key = newPhoneKey()
    let epoch
    async function packet(body, secret = key) {
      const plain = { request: randomUUID(), epoch, time: Date.now(), ...body }
      return { id, box: await sealPhone(await phoneKey(secret), id, 'phone', plain) }
    }
    async function send(message, secret = key) {
      const { box } = await post(message)
      const data = await openPhone(await phoneKey(secret), id, 'desktop', box)
      epoch = data.epoch
      return data
    }
    const call = async (body, secret = key) => send(await packet(body, secret), secret)
    const pair = () => call({ op: 'pair', key }, code)
    const sync = async (id, before) => (await call({ op: 'sync', id, before })).view
    return { id, key, code, call, send, packet, pair, sync }
  }
  return {
    dir: store,
    project,
    own,
    configure,
    origin,
    token,
    post,
    invite,
    online,
    restart: async () => {
      host.close()
      await pause(100)
      host = await start(opt)
      await online()
    },
    interrupt: async () => {
      const port = relay.port
      await relay.close()
      relay = undefined
      await until(async () => (await own('state')).phone?.phase === 'offline')
      relay = await startRelay({ ...params, port })
      await online()
    },
  }
}
test('truncated text stays decodable on iOS and preserves complete emoji', async (t) => {
  const { own, configure, invite } = await setup(t, async () => '😄' + 'a'.repeat(59997) + '🚀')
  await configure()
  const { id } = await own('private', { engine: 'Codex', question: 'a'.repeat(25) + '😎' })
  const phone = await invite()
  await phone.pair()
  await own('remote-rights', { id: phone.id, ids: [id] })
  const view = await phone.sync(id)
  assert.equal(view.records[0].title.isWellFormed(), true)
  const turn = view.thread.turns[0]
  assert.equal(turn.q.endsWith('😎'), true)
  assert.equal(turn.a.startsWith('😄'), true)
  assert.equal(turn.a.isWellFormed(), true)
  assert.equal(turn.truncated, true)
})
test('relay is opt-in, authenticated, isolated from HTTP, and pairs a single phone once', async (t) => {
  const { own, configure, origin, token, invite, post } = await setup(t)
  assert.equal((await own('state')).phone.phase, 'off')
  await assert.rejects(
    own('phone-connect', { action: 'configure', origin: 'http://public.example', token }),
    /422/
  )
  await own('phone-connect', { action: 'configure', origin, token: newPhoneKey() })
  await until(async () => (await own('state')).phone.phase === 'refused')
  await configure()
  const expired = await invite()
  const phone = await invite()
  await assert.rejects(expired.pair(), /401/)
  await assert.rejects(post({}, { origin: 'https://elsewhere.example' }), /403/)
  await assert.rejects(post({ id: phone.id, box: 'A'.repeat(85000) }), /413/)
  assert.equal((await fetch(origin + '/api/state')).status, 404)
  const result = await Promise.allSettled([phone.pair(), phone.pair()])
  assert.equal(result.filter((r) => r.status === 'fulfilled').length, 1)
  const state = await own('state')
  assert.equal(state.devices.length, 1)
  for (const value of [phone.key, phone.code, token]) assert.ok(!JSON.stringify(state).includes(value))
  await assert.rejects(own('state', {}, phone.key), /401/)
  await assert.rejects(own('claim', { code: phone.code }), /401/)
  await assert.rejects(phone.pair(), /401/)
  assert.deepEqual((await phone.sync()).records, [])
  const bad = await phone.packet({ op: 'sync' })
  bad.box = (bad.box[0] === 'A' ? 'B' : 'A') + bad.box.slice(1)
  await assert.rejects(post(bad), /401/)
  assert.equal((await phone.call({ op: 'terminal', action: 'run' })).status, 403)
  await own('revoke', { id: phone.id })
  await assert.rejects(phone.sync(), /401/)
})
test('phone sees only granted text, preserves native session and rejects stale or replayed sends', async (t) => {
  const calls = []
  const { own, configure, invite, restart, interrupt, dir } = await setup(
    t,
    async (_, engine, prompt, signal, options) => {
      calls.push({ engine, prompt, options })
      return '收到 ' + calls.length
    }
  )
  await configure()
  const { id } = await own('private', { engine: 'Codex', question: '第一条' })
  const other = await own('private', { engine: 'DSH', question: '隐藏内容' })
  const phone = await invite()
  await phone.pair()
  assert.equal((await phone.sync(id)).thread, undefined)
  await own('save-draft', { key: 'thread:' + id, text: '草稿不可见' })
  await own('remote-rights', { id: phone.id, ids: [id], reply: true })
  const view = await phone.sync(id)
  assert.equal(view.records.length, 1)
  assert.equal(view.thread.turns[0].q, '第一条')
  assert.ok(!JSON.stringify(view).includes('草稿不可见'))
  assert.ok(!JSON.stringify(view).includes('隐藏内容'))
  assert.equal((await phone.sync(other.id)).thread, undefined)
  const at = view.records[0].at
  assert.equal((await phone.call({ op: 'send', id, at, edit: true, question: '不允许' })).status, 403)
  const msg = await phone.packet({
    op: 'send',
    id,
    at,
    question: '第二条',
    write: true,
    engine: 'DSH',
    model: 'ignore',
  })
  assert.equal((await phone.send(msg)).id, id)
  assert.equal((await phone.send(msg)).status, 409)
  assert.equal((await phone.call({ op: 'send', id, at, question: '过期' })).status, 409)
  await interrupt()
  assert.equal((await phone.sync(id)).thread.turns.length, 2)
  await restart()
  assert.equal((await phone.send(msg)).status, 409)
  assert.equal((await phone.sync(id)).thread.turns.length, 2)
  assert.equal(calls.length, 3)
  assert.equal(calls[2].engine, 'Codex')
  assert.equal(calls[2].options.write, false)
  assert.ok(!fs.readFileSync(path.join(dir, 'audit.jsonl'), 'utf8').includes('第二条'))
  await own('phone-connect', { action: 'stop' })
  await assert.rejects(phone.sync(), /503|401/)
  assert.equal((await own('state')).phone.phase, 'off')
})
test('phone starts read-only chats and edits only permitted projects with approval, input and stop', async (t) => {
  const sent = []
  const { own, configure, invite } = await setup(t, async (_, engine, prompt, signal, options) => {
    sent.push(options)
    if (options.write) {
      const yes = await options.approve({ kind: 'command', detail: '确认测试请求' })
      assert.equal(yes, true)
      const answer = await options.askUser([{ id: 'one', header: '选项', question: '继续？' }], signal)
      return '已选 ' + answer[0]
    }
    if (prompt.includes('长任务')) await new Promise((r) => signal.addEventListener('abort', r, { once: true }))
    return 'done'
  })
  await configure()
  const phone = await invite()
  await phone.pair()
  const project = await own('add-project')
  const create = { op: 'send', engine: 'Codex', question: 'Hello!' }
  assert.equal((await phone.call(create)).status, 403)
  await own('remote-rights', {
    id: phone.id,
    ids: [],
    start: true,
    reply: true,
    stop: true,
    answer: true,
    approve: true,
    edit: true,
    projects: [project.id],
  })
  assert.equal((await phone.call({ ...create, projectId: 'elsewhere' })).status, 403)
  assert.equal((await phone.call({ ...create, edit: true })).status, 403)
  const one = await phone.call(create)
  assert.ok(one.id)
  assert.equal(sent[0].write, false)
  assert.equal(sent[0].project, undefined)
  assert.equal(sent[0].recentDir, undefined)
  const { id } = await phone.call({ ...create, projectId: project.id, edit: true })
  assert.ok(id)
  const record = async () => (await phone.sync(id)).records.find((x) => x.id === id)
  const waiting = await until(async () => {
    const r = await record()
    return r.approval && r
  })
  const { at, approval } = waiting
  assert.equal(sent[1].write, true)
  const decide = { op: 'decide', id, at, requestId: approval.requestId, allow: true }
  assert.equal((await phone.call(decide)).error, undefined)
  assert.equal((await phone.call(decide)).status, 409)
  const input = await until(async () => (await record()).input)
  assert.equal(
    (await phone.call({ op: 'answer', id, at, requestId: input.requestId, answers: ['继续'] })).error,
    undefined
  )
  await until(async () => (await phone.sync(id)).thread.turns[0].a === '已选 继续')
  await phone.call({ op: 'send', id, at, question: '长任务' })
  const running = await record()
  assert.equal(running.status, 'busy')
  assert.equal((await phone.call({ op: 'stop', id, at: running.at })).error, undefined)
  await until(async () => (await record()).status !== 'busy')
  assert.equal((await phone.call({ op: 'logout' })).error, undefined)
  await assert.rejects(phone.sync(), /401/)
})
test('a read-only phone turn never consumes a local draft, project preference or desktop edit grant', async (t) => {
  const writes = []
  const { own, invite, configure } = await setup(t, async (_a, _b, _c, _s, options) => {
    writes.push(options.write)
    return 'ok'
  })
  await configure()
  const { id: projectId } = await own('add-project')
  const { id } = await own('private', {
    engine: 'Codex',
    projectId,
    question: '电脑工作',
    write: true,
    confirmWrite: projectId,
    rememberWrite: true,
  })
  await until(async () => !(await own('state')).running.length)
  const phone = await invite()
  await phone.pair()
  const other = await invite()
  await other.pair()
  await own('remote-rights', { id: phone.id, ids: [id], reply: true })
  await own('save-draft', { key: 'thread:' + id, text: '仅在本机' })
  const before = await own('state')
  assert.ok(before.editGrants.includes(id))
  const view = await phone.sync(id)
  assert.equal(view.records[0].editable, false)
  assert.equal((await other.sync(id)).thread, undefined)
  const at = view.records[0].at
  assert.equal((await other.call({ op: 'send', id, at, question: '不可见' })).status, 403)
  assert.equal((await phone.call({ op: 'send', id, at, question: '仅查看' })).id, id)
  await until(async () => !(await own('state')).running.length)
  const after = await own('state')
  assert.deepEqual(after.drafts, before.drafts)
  assert.equal(after.lastProjectId, before.lastProjectId)
  assert.ok(after.editGrants.includes(id))
  assert.deepEqual(writes, [true, false])
  await own('remote-rights', { id: phone.id, ids: [], reply: true })
  assert.equal((await phone.sync(id)).thread, undefined)
  await own('revoke', { id: phone.id })
  assert.deepEqual((await other.sync()).records, [])
})
test('native links enforce desktop security policy and cancellation invalidates unclaimed invitations', async (t) => {
  const { own, invite, configure } = await setup(t)
  await configure()
  const cancelled = await invite()
  await own('cancel-pair')
  await assert.rejects(cancelled.pair(), /401/)
  const active = await invite()
  await active.pair()
  await own('phone-connect', { action: 'stop' })
  await assert.rejects(active.sync(), /401|503/)
  const noVault = await setup(t, undefined, { vault: undefined })
  assert.equal((await noVault.own('state')).phone, undefined)
  await assert.rejects(noVault.own('phone-invite', { name: 'iPhone' }), /403/)
})

const allTools = { files: true, upload: true, terminal: true, models: true, diff: true }
async function toolbox(t, run, extra) {
  const ctx = await setup(t, run, extra)
  await ctx.configure()
  const phone = await ctx.invite()
  await phone.pair()
  const { id: projectId } = await ctx.own('add-project')
  const grant = (rights = {}) =>
    ctx.own('remote-rights', { id: phone.id, ids: [], projects: [projectId], ...rights })
  const call = (op, params = {}) => phone.call({ op, projectId, ...params })
  return { ...ctx, phone, projectId, grant, call }
}

test('phone grants are opt-in, scoped by project, and cannot override the desktop policy', async (t) => {
  const base = await setup(t)
  const file = path.join(base.project, 'policy.json')
  fs.writeFileSync(file, JSON.stringify({ writes: false, terminal: false }))
  const { call, grant, phone } = await toolbox(t, undefined, { environment: { BULLBEAR_POLICY_FILE: file } })
  await grant({ start: true })
  for (const op of ['terminal', 'folder', 'preview', 'download', 'upload', 'diff', 'models']) {
    assert.equal((await call(op, { engine: 'Codex', scope: 'project' })).status, 403, op)
  }
  await grant({ ...allTools, edit: true })
  const view = await phone.sync()
  assert.equal(view.rights.terminal, false)
  assert.equal(view.rights.upload, false)
  assert.equal(view.rights.edit, false)
  assert.equal((await call('terminal', { action: 'read' })).status, 403)
  assert.equal((await call('upload', { path: 'a.txt' })).status, 403)
  assert.equal((await call('folder', { projectId: 'not-shared' })).status, 403)
  assert.equal((await call('folder')).folder.entries.length, 0)
})

test('phone transfer checks descendants, versions, exact chunk order, revocation and exclusive creation', async (t) => {
  const { grant, call, project, dir, interrupt, phone } = await toolbox(t)
  fs.mkdirSync(path.join(project, '文档'))
  const file = path.join(project, '文档', '说明.md')
  fs.writeFileSync(file, '内容😀\npassword=omitted\n')
  fs.writeFileSync(path.join(project, 'credentials.json'), 'private')
  fs.writeFileSync(path.join(project, '.env'), 'private')
  fs.writeFileSync(path.join(project, 'code.pem'), 'private')
  fs.symlinkSync(dir, path.join(project, 'external'), process.platform === 'win32' ? 'junction' : 'dir')
  fs.linkSync(path.join(project, 'credentials.json'), path.join(project, 'hardlink'))
  await grant({ files: true })
  const root = (await call('folder')).folder
  assert.deepEqual(
    root.entries.map((f) => f.name),
    ['文档', 'hardlink']
  )
  for (const name of [
    'external/workspace.json',
    'hardlink',
    '../workspace/workspace.json',
    'C:/abs',
    'a\\b',
    '/a',
    'credentials.json',
    '.env',
    'code.pem',
    'a:stream',
    '..',
    'NUL.txt',
  ]) {
    assert.equal((await call('preview', { path: name })).status, 403, name)
  }
  const preview = (await call('preview', { path: '文档/说明.md' })).file
  assert.equal(preview.text, '内容😀\npassword=***\n')
  const source = Buffer.alloc(511137, 224)
  source[0] = 0
  const upload = { path: '文档/手机📱.bin', transfer: randomUUID(), total: source.length }
  const send = (offset = 0, extra = {}) =>
    call('upload', {
      ...upload,
      offset,
      data: source.subarray(offset, offset + 36 * 1024).toString('base64url'),
      ...extra,
    })
  const dest = path.join(project, upload.path)
  assert.equal((await send()).status, 403)
  await grant({ files: true, upload: true })
  assert.equal((await send(0, { total: 8388609 })).status, 422)
  assert.equal((await send(0, { data: '&' })).status, 422)
  const first = await send()
  assert.equal(first.offset, 36 * 1024)
  assert.equal(fs.existsSync(dest), false)
  assert.equal((await send(first.offset + 1)).status, 409)
  await grant({ files: true })
  await grant({ files: true, upload: true })
  assert.equal((await send(first.offset)).status, 409)
  await send()
  await grant({ files: true, upload: true, models: true })
  assert.equal((await send(first.offset)).offset, first.offset * 2)
  await grant({ files: true, upload: true, projects: [] })
  await grant({ files: true, upload: true })
  assert.equal((await send(first.offset * 2)).status, 409)
  await send()
  await interrupt()
  await phone.sync()
  assert.equal((await send(first.offset)).status, 409)
  for (let i = 0; i < source.length; i += 36 * 1024)
    assert.equal((await send(i)).offset, Math.min(i + 36 * 1024, source.length))
  assert.deepEqual(fs.readFileSync(dest), source)
  assert.equal((await send()).status, 409)
  assert.equal(
    (await call('upload', { path: '空.txt', total: 0, offset: 0, data: '', transfer: randomUUID() })).offset,
    0
  )
  const binary = (await call('preview', { path: upload.path })).file
  assert.equal(binary.text, undefined)
  const download = (offset) => call('download', { path: upload.path, revision: binary.revision, offset })
  const a = await download(0),
    b = await download(a.offset)
  assert.equal(b.offset, source.length)
  assert.deepEqual(Buffer.concat([a, b].map((r) => Buffer.from(r.file.data, 'base64url'))), source)
  fs.appendFileSync(dest, '!')
  assert.equal((await download(0)).status, 409)
  assert.ok(!fs.readFileSync(path.join(dir, 'audit.jsonl'), 'utf8').includes('说明.md'))
})

test('phone diff distinguishes a prior turn, whole session and explicitly authorized repository', async (t) => {
  const { execFileSync } = require('node:child_process')
  let index = 0
  const { project, own, projectId, grant, phone, call } = await toolbox(
    t,
    async (_, engine, prompt, signal, options) => {
      fs.writeFileSync(path.join(options.project.dir, 'main.txt'), 'v' + ++index + '\n')
      return 'done'
    }
  )
  const git = (...args) => execFileSync('git', args, { cwd: project, windowsHide: true, stdio: 'pipe' })
  git('init', '-q')
  fs.writeFileSync(path.join(project, 'main.txt'), 'v0\n')
  git('add', 'main.txt')
  git('-c', 'user.name=test', '-c', 'user.email=test@localhost', 'commit', '-qm', 'fixture')
  const ask = (id) =>
    own('private', { id, engine: 'Codex', projectId, confirmWrite: projectId, question: 'edit', write: true })
  const { id } = await ask()
  await grant({ diff: true, projects: [], ids: [id] })
  const ready = () =>
    until(async () => {
      const v = await phone.sync(id)
      return v.records[0].status === 'done' && v
    })
  const at = (await ready()).records[0].at
  await ask(id)
  const view = await ready()
  assert.equal(view.thread.turns[0].changes, 1)
  assert.equal(view.records[0].projectId, undefined)
  const snapshot = await phone.call({ op: 'diff', scope: 'turn', id, at })
  assert.ok(snapshot.diff.files[0].lines.includes('+v1'))
  assert.equal(snapshot.diff.files[0].parts, undefined)
  const aggregate = await phone.call({ op: 'diff', scope: 'session', id })
  assert.ok(aggregate.diff.files[0].lines.includes('-v0'))
  assert.ok(aggregate.diff.files[0].lines.includes('+v2'))
  assert.equal((await call('diff', { scope: 'project' })).status, 403)
  await grant({ diff: true })
  assert.equal((await phone.call({ op: 'diff', scope: 'turn', id, at })).status, 403)
  fs.writeFileSync(path.join(project, '.env'), 'SECRET')
  fs.writeFileSync(path.join(project, 'secret.json'), 'SECRET')
  const workspace = await call('diff', { scope: 'project' })
  assert.deepEqual(
    workspace.diff.files.map((f) => f.name),
    ['main.txt']
  )
  assert.ok(!JSON.stringify(workspace).includes('SECRET'))
  fs.linkSync(path.join(project, 'secret.json'), path.join(project, 'ordinary.txt'))
  const linked = await call('diff', { scope: 'project' })
  assert.ok(!JSON.stringify(linked).includes('SECRET'))
  assert.equal(linked.diff.files.find(f => f.name === 'ordinary.txt')?.lines.length, 0)
  assert.equal((await call('folder')).status, 403)
})

test('mobile shells keep state per device and are dropped on disconnect, exit and rights changes', async (t) => {
  const { own, grant, call, projectId, invite, phone, interrupt } = await toolbox(t)
  const shell = (action, command, revision) =>
    call('terminal', { action, command, revision }).then((r) => r.terminal)
  const windows = process.platform === 'win32'
  await grant({ terminal: true })
  assert.equal((await shell('read')).running, false)
  await shell('send', windows ? "$linkuExample = '中文'" : "linkuExample='中文'")
  await shell('send', windows ? "Write-Output ($linkuExample + '456')" : 'echo "${linkuExample}456"')
  const text = await until(async () => {
    const out = await shell('read')
    return out?.text?.includes('中文456') && out
  }, 12000)
  assert.equal(text.running, true)
  assert.equal((await shell('read', undefined, text.revision)).text, undefined)
  await grant({ terminal: true, diff: true })
  assert.equal((await shell('read')).running, true)
  assert.equal((await shell('read')).revision, text.revision)
  const other = await invite()
  await other.pair()
  await own('remote-rights', { id: other.id, ids: [], terminal: true, projects: [projectId] })
  assert.equal((await other.call({ op: 'terminal', action: 'read', projectId })).terminal.running, false)
  await grant()
  await grant({ terminal: true })
  assert.equal((await shell('read')).running, false)
  await shell('send', 'echo testing')
  await interrupt()
  await phone.sync()
  assert.equal((await shell('read')).running, false)
  await shell('send', 'exit')
  await until(async () => !(await shell('read')).running, 10000)
  assert.equal((await shell('send', 'echo restarted')).running, true)
  assert.equal((await shell('stop')).running, false)
  assert.equal((await shell('read')).text, '')
})

test('model selector validates the advertised catalog, keeps account binding and separates fast mode from effort', async (t) => {
  const sent = []
  const makeCatalog = () => ({
    list: async () =>
      ['default', 'extra'].map((id) => ({
        id,
        label: 'profile ' + id,
        home: 'hiddenPath',
        base: 'one',
        plan: 'personalPlan',
        models: [
          { id: 'one', efforts: ['low', 'high'], fast: true },
          { id: 'two', efforts: ['medium'] },
        ],
      })),
    select: async (name, id = 'default', model = '', serviceTier) => ({ id, model, label: name, serviceTier }),
  })
  const { call, phone, grant } = await toolbox(
    t,
    async (_, engine, prompt, signal, options) => {
      sent.push(options)
      return 'done'
    },
    { makeCatalog }
  )
  await grant({ start: true, models: true, reply: true })
  const catalog = (await call('models', { engine: 'Codex' })).models
  assert.ok(!JSON.stringify(catalog).match(/hiddenPath|personalPlan/))
  const key = (label, model) =>
    catalog.options.find((o) => o.label === 'profile ' + label && o.model === model).key
  const choice = key('extra', 'one')
  const send = { question: 'test', engine: 'Codex', choice, effort: 'high', serviceTier: 'priority' }
  assert.equal((await call('send', { ...send, choice: 'unlisted' })).status, 409)
  assert.equal((await call('send', { ...send, effort: 'max' })).status, 422)
  assert.equal((await call('send', { ...send, choice: key('extra', 'two'), effort: 'medium' })).status, 422)
  const dsh = (await call('models', { engine: 'DSH' })).models
  assert.equal(dsh.options[0].efforts, undefined)
  assert.equal((await call('send', { ...send, engine: 'DSH', choice: dsh.options[0].key })).status, 422)
  const { id } = await call('send', send)
  const at = (await phone.sync(id)).records[0].at
  assert.equal(sent.length, 1)
  assert.equal(sent[0].config.id, 'extra')
  assert.equal(sent[0].config.serviceTier, 'priority')
  assert.equal(sent[0].effort, 'high')
  const next = (await phone.call({ op: 'models', id, at })).models
  assert.equal(next.current, choice)
  assert.equal(next.options.length, 3)
  const reply = { op: 'send', id, at, question: 'try another', choice: key('default', 'one') }
  assert.equal((await phone.call(reply)).status, 409)
  assert.equal((await phone.call({ ...reply, choice: key('extra', 'two'), effort: 'medium' })).id, id)
  assert.equal(sent[1].config.model, 'two')
  assert.equal(sent[1].config.serviceTier, undefined)
  await grant({ ids: [id], reply: true })
  assert.equal((await phone.call({ ...reply, at: (await phone.sync(id)).records[0].at })).status, 403)
  assert.equal(sent.length, 2)
})

test('phone loads only the requested Codex profile, retries directory failures and never leaks provider details', async (t) => {
  const calls = []
  const entries = ['default', 'other-local-id'].map((id, i) => ({
    id,
    directory: 'api',
    label: i ? 'Other' : 'Home',
    base: 'base',
    models: [{ id: 'base' }],
    home: '/local-path',
    plan: 'private-plan',
  }))
  const makeCatalog = () => ({
    list: async () => entries,
    refresh: async (id) => {
      calls.push(id)
      if (calls.length === 1) throw Error('secret-path-from-provider')
      const row = entries.find((x) => x.id === id)
      row.models = [{ id: id === 'default' ? 'main' : 'second' }]
      row.checkedAt = Date.now()
      return row
    },
    select: async (name, id = 'default', model = '') => ({ id, model, label: name }),
  })
  const { call, grant, phone } = await toolbox(t, async () => 'ok', { makeCatalog })
  await grant({ start: true, reply: true, models: true })
  const query = { engine: 'Codex' }
  const fallback = (await call('models', query)).models
  assert.equal(fallback.unavailable, true)
  assert.ok(fallback.options.some((o) => o.model === 'base'))
  assert.doesNotMatch(JSON.stringify(fallback), /other-local-id|local-path|private-plan|secret-path/)
  assert.equal(fallback.sources.length, 1)
  const source = fallback.sources[0].key
  assert.equal((await call('models', { ...query, source: 'other-local-id' })).status, 409)
  const refresh = (await call('models', query)).models
  assert.ok(!refresh.unavailable && refresh.options.some((o) => o.model === 'main'))
  const other = (await call('models', { ...query, source })).models
  assert.ok(!other.sources && other.options.some((o) => o.model === 'second'))
  const choice = other.options.find((o) => o.model === 'main').key
  const { id } = await call('send', { ...query, choice, question: 'start' })
  const at = (await phone.sync(id)).records[0].at
  assert.equal((await phone.call({ op: 'models', id, at, source })).status, 409)
  await grant({ start: true })
  assert.equal((await call('models', { ...query, source })).status, 403)
  assert.deepEqual(calls, ['default', 'default', 'other-local-id'])
})

// No TCP close frame arrives when the relay host loses power. Exercise the
// watchdog without requiring a real outage or waiting minutes on every build.
test('phone reconnects on silent network loss, handshake errors and a released slot; explicit stop wins', (t) => {
  const { phoneLink } = require('../build/host/phone')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'linku-timeouts-'))
  const Native = globalThis.WebSocket
  const sockets = []
  let dropped = 0
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: Date.now() })
  class TestSocket {
    readyState = 0
    sent = []
    constructor() {
      sockets.push(this)
    }
    send(value) {
      this.sent.push(JSON.parse(value))
    }
    online() {
      this.readyState = 1
      this.onopen()
      this.onmessage({ data: '{"ready":true}' })
    }
    close() {
      this.readyState = 2
    } // Deliberately never complete a TCP close.
    closed(code) {
      this.readyState = 3
      this.onclose({ code })
    }
  }
  globalThis.WebSocket = TestSocket
  const link = phoneLink({
    dir,
    vault,
    changed() {},
    disconnected() {
      dropped++
    },
  })
  t.after(() => {
    link.close()
    globalThis.WebSocket = Native
    t.mock.timers.reset()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  const tick = (ms) => t.mock.timers.tick(ms)
  link.control('configure', 'https://relay.example', newPhoneKey())
  const original = sockets[0]
  original.online()
  assert.equal(link.status().phase, 'online')
  tick(7000)
  assert.deepEqual(original.sent.at(-1), { ping: true })
  tick(14000)
  assert.equal(original.readyState, 2)
  assert.equal(link.status().phase, 'offline')
  tick(1501)
  assert.equal(sockets.length, 2)
  original.closed(4003)
  assert.equal(link.status().phase, 'connecting')
  tick(14000)
  assert.equal(link.status().phase, 'offline')
  link.resume()
  assert.equal(sockets.length, 3)
  sockets.at(-1).onerror()
  assert.equal(link.status().phase, 'offline')
  tick(4501)
  for (let i = 0; i < 5; i++) {
    const last = sockets.at(-1)
    last.closed(4009)
    assert.equal(link.status().phase, 'occupied')
    tick(30501)
    assert.notEqual(last, sockets.at(-1))
  }
  sockets.at(-1).online()
  assert.equal(link.status().phase, 'online')
  assert.ok(dropped >= 3)
  sockets.at(-1).closed(4003)
  const attempts = sockets.length
  link.resume()
  tick(100000)
  assert.equal(sockets.length, attempts)
  link.control('start')
  sockets.at(-1).onerror()
  link.control('stop')
  tick(100000)
  link.resume()
  assert.equal(sockets.length, attempts + 1)
  assert.equal(link.status().phase, 'off')
})

test('personal iPhone follows current and future threads and projects, separately from host tool grants', async (t) => {
  const { own, invite, configure, restart } = await setup(t)
  await configure()
  const before = await own('private', { engine: 'Codex', question: 'before pairing' })
  const phone = await invite(true)
  await phone.pair()
  const limited = await invite()
  await limited.pair()
  const original = await phone.sync(before.id)
  assert.equal(original.rights.personal, true)
  assert.equal(original.thread.turns[0].q, 'before pairing')
  const folder = await own('add-project')
  const after = await own('private', { engine: 'DSH', question: 'after pairing', projectId: folder.id })
  const updated = await phone.sync(after.id)
  assert.deepEqual(new Set(updated.records.map((r) => r.id)), new Set([before.id, after.id]))
  assert.equal(updated.projects[0].id, folder.id)
  assert.equal(updated.projects[0].tools, false)
  assert.equal((await limited.sync()).records.length, 0)
  assert.equal((await phone.call({ op: 'folder', projectId: folder.id })).status, 403)
  assert.equal(
    (await phone.call({ op: 'send', edit: true, engine: 'Codex', projectId: folder.id, question: 'edit' }))
      .status,
    403
  )
  const msg = await phone.call({ op: 'send', engine: 'Codex', projectId: folder.id, question: 'new' })
  assert.ok(msg.id)
  await restart()
  const next = await phone.sync(msg.id)
  assert.equal(next.records.length, 3)
  assert.equal(next.thread.turns[0].q, 'new')
  await own('remote-rights', { id: phone.id, ids: [] })
  assert.equal((await phone.sync()).records.length, 0)
  assert.equal((await phone.call({ op: 'signIn' })).status, 422)
})

test('verified phone login binds to the exact desktop account and device, no bearer credentials leave desktop', async (t) => {
  const { cloudMock, origin, publishable } = require('./account-fixture.cjs')
  const { account, phoneBrowser } = cloudMock()
  const { own, invite, configure, restart } = await setup(t, undefined, { desktopAccount: account })
  await configure()
  const { id } = await own('private', { engine: 'Codex', question: 'only the owner' })
  const phone = await invite()
  await phone.pair()
  const other = await invite()
  await other.pair()
  const empty = await phone.sync()
  await own('account', { op: 'connect', origin, key: publishable })
  await own('account', { op: 'login', provider: 'apple' })
  const view = (await phone.call({ op: 'sync', revision: empty.revision })).view
  assert.equal(view.provider, 'apple')
  assert.equal(view.records.length, 0)
  async function begin(same) {
    const { login } = await phone.call({ op: 'signIn' })
    assert.ok(login)
    assert.doesNotMatch(
      JSON.stringify(login),
      /access-only|publishable|refresh-only|phone-only|email|code_verifier/
    )
    return { op: 'verifySignIn', ticket: login.ticket, code: phoneBrowser(login.url, same) }
  }
  const mismatch = await begin(false)
  assert.equal((await phone.call(mismatch)).status, 422)
  assert.equal((await phone.sync()).records.length, 0)
  const correct = await begin(true)
  assert.equal((await other.call(correct)).status, 422)
  assert.equal((await phone.call(correct)).status, undefined)
  assert.equal((await other.sync()).records.length, 0)
  const owner = await phone.sync(id)
  assert.equal(owner.signedIn, true)
  assert.equal(owner.thread.turns[0].q, 'only the owner')
  assert.equal(owner.rights.approve, false)
  assert.doesNotMatch(
    JSON.stringify(owner),
    /access-only|publishable|refresh-only|phone-only|example.invalid|ownerBinding/
  )
  await restart()
  assert.equal((await phone.sync()).signedIn, true)
  await phone.call({ op: 'signOut' })
  assert.equal((await phone.sync()).records.length, 0)
  assert.equal((await phone.call(correct)).status, 422)
  assert.equal((await phone.call(await begin(true))).status, undefined)
  await own('account', { op: 'logout' })
  assert.equal((await phone.sync()).records.length, 0)
  assert.equal((await phone.sync()).provider, undefined)
})
