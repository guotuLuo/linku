require('./isolated-homes.cjs')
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
  let offset = 0
  const data = { question: '', answer: '' }
  do {
    const { turnText } = await phone.call({ op: 'turnText', id, revision: turn.textKey, offset })
    assert.ok(turnText.text.isWellFormed())
    data[turnText.kind] += turnText.text
    offset = turnText.next
  } while (offset)
  assert.equal(data.question, turn.q)
  assert.equal(data.answer, '😄' + 'a'.repeat(59997) + '🚀')
  await own('remote-rights', { id: phone.id, ids: [] })
  assert.equal((await phone.call({ op: 'turnText', id, revision: turn.textKey })).status, 403)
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
  const envelope = await phone.packet({ op: 'sync' })
  await assert.rejects(post({ ...envelope, text: 'no plaintext' }), /400/)
  const { box } = await post(envelope)
  assert.deepEqual((await openPhone(await phoneKey(phone.key), phone.id, 'desktop', box)).view.records, [])
  assert.equal((await phone.send(envelope)).status, 409)
  await assert.rejects(openPhone(await phoneKey(phone.key), phone.id, 'phone', box))
  await assert.rejects(openPhone(await phoneKey(phone.key), randomUUID(), 'desktop', box))
  await assert.rejects(openPhone(await phoneKey(newPhoneKey()), phone.id, 'desktop', box))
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

test('historical fractional and repeated milliseconds permit scrolling to the oldest turn on iOS', async (t) => {
  const { own, dir, invite, configure, restart } = await setup(t)
  await configure()
  const phone = await invite(true)
  await phone.pair()
  const file = path.join(dir, 'workspace.json')
  const data = JSON.parse(fs.readFileSync(file, 'utf8'))
  const id = randomUUID()
  const at = Date.now() - 10000
  data.threads.push({
    id,
    title: '分数时间',
    engine: 'Codex',
    privateLocal: true,
    at,
    pairs: Array.from({ length: 34 }, (_, i) => ({
      q: 'turn' + i,
      a: 'ok',
      at: at + 0.45,
      status: 'done',
      inherited: true,
    })),
  })
  fs.writeFileSync(file, JSON.stringify(data))
  await restart()
  const view = await phone.sync(id)
  const record = view.records.find((r) => r.id === id)
  assert.equal(record.at, at)
  let page = view.thread
  const turns = []
  while (page) {
    turns.unshift(...page.turns)
    assert.ok(turns.length <= 34)
    if (!page.more) break
    page = (await phone.sync(id, turns[0].at)).thread
  }
  assert.deepEqual(
    turns.map((p) => p.at),
    Array.from({ length: 34 }, (_, i) => at - 33 + i)
  )
  assert.equal(turns[0].q, 'turn0')
  assert.equal((await phone.call({ op: 'send', id, at, question: 'next' })).id, id)
  await until(async () => !(await own('state')).running.length)
})

test('personal indexes page through the relay and never merge across visibility changes', async (t) => {
  const { own, dir, invite, configure, restart } = await setup(t)
  await configure()
  const phone = await invite(true)
  await phone.pair()
  const file = path.join(dir, 'workspace.json')
  const data = JSON.parse(fs.readFileSync(file, 'utf8'))
  const at = Date.now() - 10000
  for (let i = 0; i < 5200; i++) {
    const id = randomUUID()
    const project = { id: randomUUID(), name: '项目-' + i, dir: path.join(dir, 'folder' + i), git: false }
    if (i < 520) data.projects.push(project)
    data.threads.push({
      id,
      title: '历史'.repeat(34) + i,
      engine: 'Codex',
      privateLocal: true,
      at: at + i,
      projectId: data.projects[i % 520].id,
      pairs: [{ q: 'turn' + i, a: 'ok', at: at + i + 0.45, status: 'done', inherited: true }],
    })
  }
  fs.writeFileSync(file, JSON.stringify(data))
  await restart()
  const id = data.threads[0].id
  const first = await phone.sync(id)
  assert.equal(first.thread.turns[0].q, 'turn0')
  assert.ok(first.next && first.pageKey)
  assert.equal(first.records.length, first.next)
  let view = first
  const records = [...view.records]
  const projects = [...view.projects]
  while (view.next) {
    const response = await phone.call({ op: 'sync', id, offset: view.next, revision: first.pageKey })
    assert.ok(response.view)
    view = response.view
    assert.equal(view.pageKey, first.pageKey)
    assert.equal(view.thread, undefined)
    records.push(...view.records)
    projects.push(...view.projects)
    assert.ok(records.length <= data.threads.length)
  }
  assert.deepEqual(
    records.map((r) => r.id),
    data.threads.map((t) => t.id).reverse()
  )
  assert.deepEqual(
    projects.map((p) => p.id),
    data.projects.map((p) => p.id)
  )
  const next = { op: 'sync', id, offset: first.next, revision: first.pageKey }
  assert.equal((await phone.call({ ...next, offset: -1 })).status, 403)
  assert.equal((await phone.call({ ...next, id: records[0].id })).view, undefined)
  await own('remote-rights', { id: phone.id, ids: [] })
  assert.equal((await phone.call(next)).view, undefined)
  assert.equal((await phone.sync()).records.length, 0)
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

test('same-account sign-in without a QR code joins using a one-use, owner-scoped desktop listing', async (t) => {
  const { cloudMock, origin, publishable } = require('./account-fixture.cjs')
  const { createECDH, hkdfSync } = require('node:crypto')
  const { account, directory, traffic } = cloudMock()
  const {
    own,
    post,
    configure,
    origin: relay,
    restart,
  } = await setup(t, undefined, { desktopAccount: account })
  const ready = () => until(async () => (await own('state')).phone?.discovery === 'ready')
  await configure()
  await assert.rejects(own('phone-connect', { action: 'discover' }), /422/)
  const { id } = await own('private', { engine: 'Codex', question: 'private-conversation' })
  await own('account', { op: 'connect', origin, key: publishable })
  await own('account', { op: 'login', provider: 'google' })
  assert.equal(directory.size, 0)
  assert.equal((await own('account', { op: 'state' })).phoneService, undefined)
  await own('phone-connect', { action: 'discover' })
  await ready()
  const service = await own('account', { op: 'phone-service' })
  assert.equal(service.phoneService, 'linku-login|' + origin + '|' + publishable + '|google')
  const first = [...directory.values()][0]
  assert.equal(first.relay, relay)
  assert.doesNotMatch(JSON.stringify(first), /private-conversation|access-only|sb_publishable|email/)
  const requests = traffic.length
  await assert.rejects(post({ id: randomUUID(), box: 'a'.repeat(112) }), /401/)
  assert.equal(traffic.length, requests)
  function sign(row) {
    const ecdh = createECDH('prime256v1')
    row.phone_key = ecdh.generateKeys().toString('base64url')
    const key = ecdh.computeSecret(Buffer.from(row.desktop_key, 'base64url'))
    const secret = Buffer.from(
      hkdfSync('sha256', key, row.invitation, 'linku/1/account-pairing', 32)
    ).toString('base64url')
    const deviceKey = newPhoneKey()
    async function call(body, raw = deviceKey) {
      const key = await phoneKey(raw)
      const id = row.invitation
      const box = await sealPhone(key, id, 'phone', { request: randomUUID(), ...body })
      const reply = await post({ id, box })
      return openPhone(key, id, 'desktop', reply.box)
    }
    return { pair: () => call({ op: 'pair', key: deviceKey }, secret), sync: () => call({ op: 'sync', id }) }
  }
  const wrong = sign(first)
  first.owner = randomUUID()
  await assert.rejects(wrong.pair(), /401/)
  assert.equal((await own('state')).devices.length, 0)
  await own('phone-connect', { action: 'hide' })
  await own('phone-connect', { action: 'discover' })
  await ready()
  const listing = [...directory.values()].find((x) => x.invitation !== first.invitation)
  const device = sign(listing)
  assert.equal((await device.pair()).id, listing.invitation)
  await ready()
  assert.notEqual(directory.get(listing.slot).invitation, listing.invitation)
  await assert.rejects(device.pair(), /401/)
  const view = (await device.sync()).view
  assert.equal(view.thread.turns[0].q, 'private-conversation')
  assert.equal(view.signedIn, true)
  assert.equal(view.rights.personal, true)
  for (const key of ['approve', 'edit', 'terminal', 'upload', 'files', 'stop']) assert.ok(!view.rights[key])
  await restart()
  await ready()
  assert.equal((await device.sync()).view.records.length, 1)
  assert.equal((await own('state')).devices.length, 1)
  const next = sign(directory.get(listing.slot))
  await own('account', { op: 'logout' })
  await assert.rejects(next.pair(), /401/)
  assert.equal((await device.sync()).view.records.length, 0)
  assert.equal((await own('state')).phone.discovery, undefined)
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

test('iPhone project picker uses scoped handles, never follows links or grants file tools', async (t) => {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'linku-places-')))
  t.after(() => fs.promises.rm(root, { recursive: true, force: true }))
  const desktopDir = path.join(root, 'Desktop')
  const folder = path.join(desktopDir, '新项目')
  fs.mkdirSync(path.join(folder, 'src'), { recursive: true })
  fs.mkdirSync(path.join(desktopDir, '.ssh'))
  fs.writeFileSync(path.join(desktopDir, 'private.txt'), 'hidden')
  fs.symlinkSync(folder, path.join(desktopDir, 'link'), process.platform === 'win32' ? 'junction' : 'dir')
  const { own, configure, invite } = await setup(t, undefined, { desktopDir })
  await configure()
  const phone = await invite(true)
  await phone.pair()
  const second = await invite()
  await second.pair()
  for (const op of ['projectFolders', 'addProject', 'library', 'importHistory'])
    assert.equal((await second.call({ op, personal: true })).status, 403)
  const folders = async (key) => (await phone.call({ op: 'projectFolders', key })).folders
  const [desktop] = await folders()
  assert.equal(desktop.name, '桌面')
  assert.equal((await phone.call({ op: 'addProject', key: desktop.id })).status, 409)
  const children = await folders(desktop.id)
  assert.deepEqual(
    children.map((c) => c.name),
    ['新项目']
  )
  const key = children[0].id
  assert.ok(!JSON.stringify(children).includes(root))
  assert.equal((await phone.call({ op: 'addProject', key: folder })).status, 409)
  await own('remote-rights', { id: second.id, ids: [], personal: true, start: true })
  assert.equal((await second.call({ op: 'addProject', key })).status, 409)
  const result = await phone.call({ op: 'addProject', key, path: root })
  assert.ok(result.id)
  assert.equal((await phone.call({ op: 'addProject', key })).id, result.id)
  const projects = (await own('state')).projects
  assert.equal(projects.length, 1)
  assert.equal(projects[0].dir, folder)
  assert.equal((await phone.call({ op: 'folder', projectId: result.id })).status, 403)
  const nested = (await folders(key))[0]
  fs.renameSync(path.join(folder, 'src'), path.join(folder, 'old'))
  fs.symlinkSync(root, path.join(folder, 'src'), process.platform === 'win32' ? 'junction' : 'dir')
  assert.equal((await phone.call({ op: 'addProject', key: nested.id })).status, 409)
  await own('remote-rights', { id: phone.id, ids: [], personal: true })
  assert.equal((await phone.call({ op: 'addProject', key })).status, 409)
})

function nativeHistoryFixture(t) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'linku-index-')))
  t.after(() => fs.promises.rm(root, { recursive: true, force: true }))
  for (const name of ['CODEX_HOME', 'DSH_HOME', 'OPENCODE_DB']) {
    const old = process.env[name]
    t.after(() => {
      if (old === undefined) delete process.env[name]
      else process.env[name] = old
    })
    process.env[name] = path.join(root, name)
  }
  const desktopDir = path.join(root, 'Desktop'),
    folder = path.join(desktopDir, '工程')
  fs.mkdirSync(folder, { recursive: true })
  const ids = { Codex: randomUUID(), DSH: randomUUID(), OpenCode: 'ses_testpreview' }
  const codex = path.join(process.env.CODEX_HOME, 'sessions')
  fs.mkdirSync(codex, { recursive: true })
  const dump = (id, cwd) =>
    fs.writeFileSync(
      path.join(codex, 'rollout-2027-' + id + '.jsonl'),
      [
        { type: 'session_meta', payload: { id, cwd } },
        { type: 'response_item', payload: { role: 'user', type: 'message', content: 'Codex preview' } },
        {
          type: 'response_item',
          payload: { role: 'assistant', type: 'message', content: 'historical answer' },
        },
      ]
        .map((s) => JSON.stringify(s) + '\n')
        .join('')
    )
  dump(ids.Codex, folder)
  dump(randomUUID(), root)
  const dsh = path.join(process.env.DSH_HOME, 'sessions', ids.DSH)
  fs.mkdirSync(dsh, { recursive: true })
  fs.writeFileSync(
    path.join(dsh, 'session.v4.jsonl.zstd'),
    require('node:zlib').zstdCompressSync(
      Buffer.from(
        [
          { type: 'session', id: ids.DSH, cwd: folder },
          { type: 'user/message', data: { role: 'user', content: 'DSH preview' } },
          { type: 'assistant/message', data: { role: 'assistant', content: 'historical answer' } },
        ]
          .map((s) => JSON.stringify(s) + '\n')
          .join('')
      )
    )
  )
  const db = new (require('node:sqlite').DatabaseSync)(process.env.OPENCODE_DB)
  db.exec(
    'CREATE TABLE session(id,title,directory,time_updated);CREATE TABLE message(id,session_id,data,time_created);CREATE TABLE part(message_id,data,time_created)'
  )
  db.prepare('INSERT INTO session VALUES (?,?,?,?)').run(ids.OpenCode, 'OpenCode preview', folder, Date.now())
  for (const [idx, role] of ['user', 'assistant'].entries()) {
    db.prepare('INSERT INTO message VALUES (?,?,?,?)').run(
      idx,
      ids.OpenCode,
      JSON.stringify({ role }),
      Date.now() + idx
    )
    db.prepare('INSERT INTO part VALUES (?,?,?)').run(
      idx,
      JSON.stringify({ type: 'text', text: idx ? 'historical answer' : 'OpenCode preview' }),
      idx
    )
  }
  db.close()
  return { root, desktopDir, folder, ids, dump }
}

test('personal iPhone scans three engines, links each native session once and sends only the new question', async (t) => {
  const { desktopDir, ids } = nativeHistoryFixture(t)
  const calls = []
  const { own, invite, configure } = await setup(
    t,
    async (_, engine, prompt, _signal, options) => {
      calls.push([
        engine,
        prompt,
        (options.session || options.dshSession || options.openSession)?.existing?.id,
        options.write,
      ])
      return 'latest'
    },
    {
      desktopDir,
      makeCatalog: () => ({ select: async (engine, id = 'default') => ({ id, label: engine, model: '' }) }),
    }
  )
  await configure()
  const phone = await invite(true)
  await phone.pair()
  const other = await invite()
  await other.pair()
  const sources = (await phone.call({ op: 'library' })).sources
  assert.deepEqual(sources.map((s) => s.engine).sort(), Object.keys(ids))
  assert.equal((await own('history-sources')).sources.length, 3)
  const threads = {}
  for (const source of sources) {
    const list = await phone.call({ op: 'library', source: source.id })
    assert.ok(list.history?.length)
    const row = list.history.find((r) => r.project === '工程')
    assert.ok(row?.resumable)
    assert.ok(!JSON.stringify(list).includes(ids[source.engine]))
    assert.doesNotMatch(JSON.stringify(list), /historical answer|Desktop|linku-index-|CODEX_HOME/)
    const connect = { op: 'importHistory', key: row.id, mode: 'resume' }
    if (source.engine === 'Codex') {
      const outside = list.history.find((r) => r.id !== row.id)
      assert.equal(outside.resumable, false)
      assert.equal((await phone.call({ ...connect, key: outside.id })).status, 409)
    }
    const item = await phone.call(connect)
    assert.ok(item.id, JSON.stringify(item))
    assert.equal((await phone.call(connect)).id, item.id)
    assert.equal((await phone.sync(item.id)).thread.turns[0].a, 'historical answer')
    assert.equal((await other.sync(item.id)).thread, undefined)
    threads[source.engine] = item.id
    const copy = await phone.call({ ...connect, mode: 'copy' })
    assert.ok(copy.id && copy.id !== item.id)
    assert.equal((await phone.call({ ...connect, mode: 'copy' })).id, copy.id)
    const linked = (await phone.call({ op: 'library', source: source.id })).history.find(
      (r) => r.id === row.id
    )
    assert.equal(linked.threadId, item.id)
    assert.equal(linked.copiedId, copy.id)
  }
  assert.equal((await own('state')).threads.length, 6)
  assert.equal((await own('state')).projects.length, 1)
  assert.equal(calls.length, 0)
  for (const [engine, id] of Object.entries(threads)) {
    const page = await phone.sync(id)
    const record = page.records.find((r) => r.id === id)
    assert.ok(Number.isSafeInteger(record.at))
    assert.equal(record.at, page.thread.turns.at(-1).at)
    assert.ok(page.thread.turns.every((turn) => Number.isSafeInteger(turn.at)))
    assert.equal((await phone.call({ op: 'send', id, at: record.at, question: 'new question' })).id, id)
    await until(() => calls.some((c) => c[0] === engine))
    const call = calls.at(-1)
    assert.equal(call[2], ids[engine])
    assert.ok(!call[3])
    assert.match(call[1], /new question/)
    assert.doesNotMatch(call[1], /historical answer|preview/)
  }
  assert.equal(calls.length, 3)
})

test('paged catalog reaches old Codex and OpenCode records outside the first 200', async (t) => {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'linku-history-pages-')))
  t.after(() => fs.promises.rm(root, { recursive: true, force: true }))
  const old = process.env.OPENCODE_DB
  process.env.OPENCODE_DB = path.join(root, 'fixture.db')
  t.after(() => {
    if (old === undefined) delete process.env.OPENCODE_DB
    else process.env.OPENCODE_DB = old
  })
  const { scanHistory } = require('../build/host/history')
  const logs = path.join(root, 'sessions')
  fs.mkdirSync(logs)
  const db = new (require('node:sqlite').DatabaseSync)(process.env.OPENCODE_DB)
  db.exec(
    'CREATE TABLE session(id,title,directory,time_updated);CREATE TABLE message(id,session_id,data,time_created);CREATE TABLE part(message_id,data,time_created); BEGIN'
  )
  const session = db.prepare('INSERT INTO session VALUES (?,?,?,?)'),
    message = db.prepare('INSERT INTO message VALUES (?,?,?,?)'),
    part = db.prepare('INSERT INTO part VALUES (?,?,?)')
  for (let i = 0; i < 204; i++) {
    const id = randomUUID()
    const f = path.join(logs, 'rollout-fixture-' + id + '.jsonl')
    fs.writeFileSync(
      f,
      JSON.stringify({ type: 'session_meta', payload: { id, cwd: root } }) +
        '\n' +
        JSON.stringify({
          type: 'response_item',
          payload: { role: 'user', type: 'message', content: 'item ' + i },
        }) +
        '\n'
    )
    fs.utimesSync(f, Date.now() / 1000 - i, Date.now() / 1000 - i)
    session.run('ses_' + id, 'item ' + i, root, 1234 - i)
    message.run(i, 'ses_' + id, JSON.stringify({ role: 'user' }), i + 1)
    part.run(i, JSON.stringify({ type: 'text', text: 'item ' + i }), i + 1)
  }
  db.exec('COMMIT')
  db.close()
  for (const engine of ['Codex', 'OpenCode']) {
    const read = (offset, key) => scanHistory(engine, undefined, key, root, 'default', offset)
    const first = await read(0),
      second = await read(first.next)
    assert.equal(first.next, 200)
    assert.equal(second.next, undefined)
    assert.equal(new Set(first.rows.concat(second.rows).map((x) => x.key)).size, 204)
    const match = await read(0, second.rows.at(-1).key)
    assert.equal(match.nativeId.length >= 36, true)
    assert.equal(match.pairs.length, 1)
    if (engine === 'Codex') {
      const bulk = (offset, skip) => scanHistory(engine, root, undefined, root, 'default', offset, { skip })
      const batch = await bulk(0, new Set())
      assert.equal(batch.batch.length, 200)
      assert.equal((await bulk(batch.next, new Set())).batch.length, 4)
      const missing = await bulk(0, new Set(batch.batch.map((r) => r.key)))
      assert.equal(missing.batch.length, 4)
      assert.ok(missing.batch.some((r) => r.nativeId === match.nativeId))
      await assert.rejects(scanHistory(engine, undefined, undefined, root, 'default', 0, { skip: new Set() }))
    }
  }
})

test('ignored files and old session trees do not consume a fixed count before indexing', (t) => {
  const { readHistory, keyOf } = require('../build/host/history')
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'linku-deep-history-'))
  t.after(() => fs.promises.rm(root, { recursive: true, force: true }))
  const logs = path.join(root, 'sessions')
  const dated = path.join(logs, '2025', '01', '01')
  fs.mkdirSync(dated, { recursive: true })
  const id = randomUUID()
  fs.writeFileSync(path.join(dated, 'rollout-fixture-' + id + '.jsonl'), [
    JSON.stringify({ type: 'session_meta', payload: { id, cwd: root } }),
    JSON.stringify({ type: 'response_item', payload: { role: 'user', type: 'message', content: 'old' } }),
  ].join('\n') + '\n')
  const readdir = fs.readdirSync
  // Simulate a busy session store without creating thousands of temporary files.
  const noise = { name: 'ignored.tmp', isFile: () => true, isDirectory: () => false }
  t.mock.method(fs, 'readdirSync', (dir, ...args) => {
    const entries = readdir(dir, ...args)
    if (dir !== logs) return entries
    return [...Array(6001).fill(noise), ...entries, ...Array(6001).fill(noise)]
  })
  const key = keyOf('Codex', id)
  assert.deepEqual(readHistory('Codex', undefined, undefined, root).rows.map((r) => r.key), [key])
  assert.equal(readHistory('Codex', undefined, key, root).nativeId, id)
})

test('desktop and personal iPhone share the empty and populated project order across restart', async (t) => {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'linku-project-list-')))
  t.after(() => fs.promises.rm(root, { recursive: true, force: true, maxRetries: 3 }))
  let folder
  const { own, configure, invite, restart } = await setup(t, undefined, {
    chooseDirectory: async () => folder,
  })
  const ids = []
  for (const name of ['第一个', '第二个', '第三个']) {
    folder = path.join(root, name)
    fs.mkdirSync(folder)
    ids.push((await own('add-project')).id)
  }
  const [a, b, c] = ids
  const order = (view) => view.projects.map((p) => p.id)
  await configure()
  const personal = await invite(true)
  await personal.pair()
  const limited = await invite()
  await limited.pair()
  assert.equal((await personal.sync()).canOrganize, true)
  assert.deepEqual(order(await personal.sync()), ids)
  assert.deepEqual(order(await limited.sync()), [])
  assert.equal((await limited.call({ op: 'moveProject', projectId: c, beforeId: a })).status, 403)
  await assert.rejects(own('move-project', { projectId: a, beforeId: 'gone' }), /409/)
  await own('move-project', { projectId: c, beforeId: a })
  assert.deepEqual(order(await personal.sync()), [c, a, b])
  assert.equal((await personal.call({ op: 'moveProject', projectId: a })).error, undefined)
  assert.deepEqual(order(await own('state')), [c, b, a])
  assert.equal((await own('state')).lastProjectId, c)
  await restart()
  assert.deepEqual(order(await personal.sync()), [c, b, a])
  assert.ok((await personal.sync()).projects.every((p) => p.tools === false))
  await own('remote-rights', { id: personal.id, ids: [] })
  assert.equal((await personal.call({ op: 'moveProject', projectId: b, beforeId: c })).status, 403)
  assert.deepEqual(order(await own('state')), [c, b, a])
})

async function syncedProject(own, id) {
  const result = await until(async () => {
    const snapshot = await own('state')
    const project = snapshot.projects.find((p) => p.id === id)
    return project && project.syncStatus !== 'scanning' && snapshot
  })
  assert.equal(result.projects.find((p) => p.id === id).syncStatus, undefined)
  return result
}

test('adding a folder attaches exact, resumable Codex and DSH histories in place without running them', async (t) => {
  const { desktopDir, folder, root, ids, dump } = nativeHistoryFixture(t)
  const child = path.join(folder, '工程')
  const other = path.join(root, 'other', '工程')
  for (const dir of [child, other]) {
    fs.mkdirSync(dir, { recursive: true })
    dump(randomUUID(), dir)
  }
  const calls = []
  let selected = folder
  const { own, configure, invite, restart, dir } = await setup(
    t,
    async (_, engine, prompt, _signal, options) => {
      calls.push([engine, prompt, (options.session || options.dshSession)?.existing?.id])
      return 'continued'
    },
    { desktopDir, chooseDirectory: async () => selected }
  )
  await configure()
  const phone = await invite(true)
  await phone.pair()
  const limited = await invite()
  await limited.pair()
  const { id } = await own('add-project')
  await own('sync-project', { projectId: id })
  const first = await syncedProject(own, id)
  assert.equal(first.lastProjectId, id)
  assert.deepEqual(first.threads.map((t) => t.engine).sort(), ['Codex', 'DSH'])
  assert.ok(
    first.threads.every(
      (t) => t.projectId === id && t.pairs[0].a === 'historical answer' && t.pairs[0].inherited
    )
  )
  assert.equal(calls.length, 0)
  const linked = JSON.parse(fs.readFileSync(path.join(dir, 'workspace.json'), 'utf8')).threads
  for (const t of linked) {
    const binding = t.codexSession || t.dshSession
    assert.ok(t.privateLocal && t.nativeImport)
    assert.equal(binding.id, ids[t.engine])
    assert.equal(binding.storage, 'native')
    const item = (await own('history', { engine: t.engine, projectId: id })).rows.find((row) => row.linked)
    assert.equal(item.threadId, t.id)
  }
  assert.equal((await limited.call({ op: 'syncProject', projectId: id })).status, 403)
  assert.equal((await limited.sync()).records.length, 0)
  const [codex, dsh] = ['Codex', 'DSH'].map((engine) => linked.find((t) => t.engine === engine))
  await own('update-thread', { id: codex.id, archived: true })
  await own('update-thread', { id: dsh.id, title: '我改过的标题' })
  const extraId = randomUUID()
  dump(extraId, folder)
  selected = other
  const another = await own('add-project')
  await syncedProject(own, another.id)
  await phone.call({ op: 'syncProject', projectId: id })
  const after = await syncedProject(own, id)
  assert.equal(after.lastProjectId, another.id)
  assert.equal(after.threads.length, 4)
  assert.equal(after.threads.filter((t) => t.projectId === id).length, 3)
  assert.ok(after.threads.find((t) => t.id === codex.id).archived)
  assert.equal(after.threads.find((t) => t.id === dsh.id).title, '我改过的标题')
  assert.equal(calls.length, 0)
  await restart()
  assert.equal((await own('state')).threads.length, 4)
  await phone.sync()
  for (const t of after.threads.filter((t) => t.projectId === id && !t.archived)) {
    const view = await phone.sync(t.id)
    const at = view.records.find((r) => r.id === t.id).at
    assert.equal((await phone.call({ op: 'send', id: t.id, at, question: 'continue' })).id, t.id)
    await until(() => calls.some((c) => c[0] === t.engine))
    const call = calls.at(-1)
    assert.equal(call[2], t.engine === 'Codex' ? extraId : ids.DSH)
    assert.doesNotMatch(call[1], /historical answer|preview/)
  }
  assert.equal(calls.length, 2)
})

test('the iPhone add action syncs empty and populated projects, without issuing a file grant', async (t) => {
  const { desktopDir, folder } = nativeHistoryFixture(t)
  const { own, configure, invite } = await setup(t, undefined, { desktopDir })
  await configure()
  const phone = await invite(true)
  await phone.pair()
  const [desktop] = (await phone.call({ op: 'projectFolders' })).folders
  const key = (await phone.call({ op: 'projectFolders', key: desktop.id })).folders.find(
    (p) => p.name === path.basename(folder)
  ).id
  const { id } = await phone.call({ op: 'addProject', key })
  await syncedProject(own, id)
  assert.equal((await phone.call({ op: 'addProject', key })).id, id)
  await syncedProject(own, id)
  const view = await phone.sync()
  assert.ok(view.canSyncProjects)
  assert.equal(view.projects[0].tools, false)
  assert.deepEqual(view.records.map((r) => r.engine).sort(), ['Codex', 'DSH'])
  assert.ok(view.records.every((t) => t.projectId === id))
  assert.equal((await phone.call({ op: 'folder', projectId: id })).status, 403)
})

test('disabling native history also disables automatic project imports and manual re-sync', async (t) => {
  const { root, folder } = nativeHistoryFixture(t)
  const file = path.join(root, 'policy.json')
  fs.writeFileSync(file, JSON.stringify({ history: false }))
  const { own } = await setup(t, undefined, {
    chooseDirectory: async () => folder,
    environment: { BULLBEAR_POLICY_FILE: file },
  })
  const { id } = await own('add-project')
  await assert.rejects(own('sync-project', { projectId: id }), /403/)
  const state = await syncedProject(own, id)
  assert.equal(state.canSyncProjects, false)
  assert.deepEqual(state.threads, [])
})


test('1.8.2 imports are repaired at startup without adding new sessions; subsequent desktop and phone syncs are incremental',async t=>{
  const {desktopDir,folder,ids,dump}=nativeHistoryFixture(t)
  const calls=[]
  const {own,configure,restart,dir,invite}=await setup(t,async(_,engine,input,_signal,opts)=>{
    calls.push([engine,input,opts.session?.existing?.id])
    return 'my latest answer'
  }, {desktopDir,chooseDirectory:async()=>folder})
  await configure()
  const phone=await invite(true)
  await phone.pair()
  const {id:project}=await own('add-project')
  const first=await syncedProject(own,project)
  const thread=first.threads.find(x=>x.engine==='Codex')
  const id=thread.id
  const draftKey='thread:'+id
  await own('save-draft',{key:draftKey,text:'draft stays'})
  await own('update-thread',{id,title:'自定义',pinned:true})
  const file=path.join(dir,'workspace.json')
  const old=JSON.parse(fs.readFileSync(file))
  for(const item of old.threads) delete item.fullHistory
  old.threads.find(x=>x.id===id).pairs[0].a=''
  fs.writeFileSync(file,JSON.stringify(old))
  const native=path.join(process.env.CODEX_HOME,'sessions','rollout-2027-'+ids.Codex+'.jsonl')
  const item=(role,content)=>JSON.stringify({type:'response_item',payload:{type:'message',role,content}})+'\n'
  const lines=fs.readFileSync(native,'utf8').split('\n')
  fs.writeFileSync(native,lines[0]+'\n'+item('user','first')+item('assistant','answer')+lines.slice(1).join('\n')+
    item('user','before restart')+item('assistant','complete'))
  dump(randomUUID(),folder)
  await restart()
  const repaired=await syncedProject(own,project)
  const r=repaired.threads.find(x=>x.id===id)
  assert.equal(repaired.threads.length,2)
  assert.equal(r.title,'自定义')
  assert.equal(r.pinned,true)
  assert.equal(repaired.drafts[draftKey],'draft stays')
  assert.deepEqual(r.pairs.map(x=>x.a),['answer','historical answer','complete'])
  assert.equal(calls.length,0)
  assert.equal((await own('sync',{id})).added,0)
  fs.appendFileSync(native,item('user','external pending'))
  await own('sync-project',{projectId:project})
  const pending=await syncedProject(own,project)
  assert.equal(pending.threads.length,3)
  assert.equal(pending.threads.find(x=>x.id===id).pairs.length,4)
  fs.appendFileSync(native,item('assistant','now finished'))
  assert.equal((await phone.call({op:'syncProject',projectId:project})).status,409)
  await phone.sync(id)
  assert.ok(!(await phone.call({op:'syncProject',projectId:project})).status)
  const updated=(await syncedProject(own,project)).threads.find(x=>x.id===id)
  assert.equal(updated.pairs.length,4)
  assert.equal(updated.pairs.at(-1).a,'now finished')
  assert.equal(calls.length,0)
  await own('private',{id,projectId:project,engine:'Codex',question:'a new question'})
  await until(async()=> (await own('state')).threads.find(x=>x.id===id).pairs.at(-1).status==='done')
  assert.deepEqual(calls,[['Codex','a new question',ids.Codex]])
  fs.appendFileSync(native,item('user','a new question')+item('assistant','my latest answer')+
    item('user','last')+item('assistant','last response'))
  await own('sync-project',{projectId:project})
  const latest=(await syncedProject(own,project)).threads.find(x=>x.id===id)
  assert.equal(latest.pairs.length,6)
  assert.equal(latest.pairs[4].inherited,undefined)
  assert.equal(latest.pairs.at(-1).q,'last')
  assert.equal((await own('sync',{id})).added,0)
  assert.equal(calls.length,1)
})

async function phoneQueueClient(phone, id) {
  const view = await phone.sync(id)
  const queue = view.thread.queue
  const at = view.records.find((r) => r.id === id).at
  const call = (queueAction, fields = {}) =>
    phone.call({ op: 'queue', id, at, queueAction, queueKey: queue?.key, ...fields })
  return { queue, call, at }
}

test('phone queue: steer, reorder, edit in place while task finishes, reject stale desktop writes and send each once', async (t) => {
  const calls = [],
    guides = []
  let release
  const hold = new Promise((r) => {
    release = r
  })
  const { own, configure, invite } = await setup(t, async (_a, _b, prompt, _s, o) => {
    calls.push(prompt.split('用户：').at(-1))
    if (calls.length === 1) {
      o.registerSteer(async (text) => {
        guides.push(text)
      })
      await hold
    }
    return '完成'
  })
  t.after(release)
  await configure()
  const phone = await invite(true)
  await phone.pair()
  const { id } = await own('private', { engine: 'Codex', question: '开始' })
  const client = () => phoneQueueClient(phone, id)
  const run = async (action, params) => {
    const r = await (await client()).call(action, params)
    assert.equal(r.error, undefined, JSON.stringify(r))
  }
  const first = await client()
  assert.ok(first.queue.canSteer)
  await run('steer', { question: '直接引导' })
  await run('add', { question: '排队一' })
  assert.equal((await first.call('add', { question: '过时重复' })).status, 409)
  await own('queue', { action: 'add', id, text: '电脑排队二' })
  await run('add', { question: '排队三' })
  const [one, two, three] = (await client()).queue.items
  await run('move', { item: two.id, target: one.id })
  await run('steer', { item: three.id })
  assert.deepEqual(guides, ['直接引导', '排队三'])
  await run('begin-edit', { item: two.id })
  const top = (await client()).queue.items[0]
  assert.ok(top.editId)
  assert.equal(
    (await (await client()).call('edit', { item: two.id, question: '冒领', editId: 'x' })).status,
    409
  )
  release()
  await until(async () => (await phone.sync(id)).records[0].status === 'done')
  assert.equal(calls.length, 1)
  await run('edit', { item: two.id, question: '修改二', editId: top.editId })
  await until(async () => (await phone.sync(id)).thread.turns.length === 3)
  assert.deepEqual(calls, ['开始', '修改二', '排队一'])
  assert.deepEqual((await client()).queue.items, [])
})

test('phone queue: restricted devices never receive desktop drafts and revoked queued edits cannot inherit desktop grants', async (t) => {
  let release
  const hold = new Promise((r) => {
      release = r
    }),
    sent = []
  const { own, configure, invite } = await setup(t, async (_a, _b, _p, _s, o) => {
    sent.push(o.write)
    await hold
    return '完成'
  })
  t.after(release)
  await configure()
  const phone = await invite()
  await phone.pair()
  const project = await own('add-project')
  const { id } = await own('private', {
    engine: 'Codex',
    question: '开始',
    projectId: project.id,
    write: true,
    confirmWrite: project.id,
    rememberWrite: true,
  })
  const grant = { id: phone.id, ids: [id], reply: true, projects: [project.id] }
  await own('remote-rights', grant)
  const client = () => phoneQueueClient(phone, id)
  const add = () => client().then((p) => p.call('add', { question: '编辑项目', edit: true }))
  assert.equal((await add()).status, 403)
  await own('remote-rights', { ...grant, edit: true })
  assert.ok(!(await add()).error)
  await own('queue', { id, action: 'add', text: '私密电脑草稿' })
  const snapshot = await client()
  assert.equal(snapshot.queue.items.length, 1)
  const full = (await own('state')).threads.find((t) => t.id === id)
  assert.equal((await snapshot.call('remove', { item: full.queue[1].id })).status, 403)
  assert.ok(!JSON.stringify(await phone.sync(id)).includes('私密电脑草稿'))
  await own('remote-rights', grant)
  release()
  await until(async () => (await client()).queue.paused === 'permission')
  const denied = await client()
  assert.equal((await denied.call('resume', { item: denied.queue.items[0].id, edit: true })).status, 403)
  assert.deepEqual(sent, [true])
})

test('phone queue: recovery after failure or restart needs explicit resume and rejects a second press', async (t) => {
  let release
  const hold = new Promise((r) => {
      release = r
    }),
    sent = []
  const { own, configure, invite, restart } = await setup(t, async (_a, _b, prompt) => {
    sent.push(prompt)
    if (sent.length === 1) {
      await hold
      throw Error('模拟失败')
    }
    return '完成'
  })
  t.after(release)
  await configure()
  const phone = await invite(true)
  await phone.pair()
  const { id } = await own('private', { engine: 'DSH', question: '第一轮' })
  const client = () => phoneQueueClient(phone, id)
  const run = async (action, params) => {
    const r = await (await client()).call(action, params)
    assert.equal(r.error, undefined, JSON.stringify(r))
  }
  await run('add', { question: '第二轮' })
  release()
  await until(async () => (await client()).queue.paused === 'failed')
  await run('add', { question: '不发送' })
  const [a, b] = (await client()).queue.items
  await run('remove', { item: b.id })
  await run('begin-edit', { item: a.id })
  const editId = (await client()).queue.items[0].editId
  await run('cancel-edit', { item: a.id, editId })
  await restart()
  const saved = await client()
  assert.equal(saved.queue.paused, 'restart')
  assert.ok(saved.queue.items[0].canResume)
  assert.equal(sent.length, 1)
  assert.ok(!(await saved.call('resume', { item: a.id })).error)
  assert.equal((await saved.call('resume', { item: a.id })).status, 409)
  await until(async () => (await phone.sync(id)).records[0].status === 'done')
  assert.equal(sent.length, 2)
})

test('phone queue: editing desktop attachments preserves the files and draft, queued model and effort follow their slot', async (t) => {
  const tasks = []
  let unblock
  const hold = new Promise((r) => {
    unblock = r
  })
  const makeCatalog = () => ({
    list: async () => [
      {
        id: 'default',
        label: 'local',
        base: 'one',
        models: [
          { id: 'one', efforts: ['medium'] },
          { id: 'two', efforts: ['high'], fast: true },
        ],
      },
    ],
    select: async (name, id = 'default', model = 'one', serviceTier) => ({
      id,
      model,
      label: name,
      serviceTier,
    }),
  })
  const { own, configure, invite } = await setup(
    t,
    async (_a, _b, prompt, signal, options) => {
      tasks.push({
        prompt,
        model: options.config.model,
        tier: options.config.serviceTier,
        effort: options.effort,
      })
      if (tasks.length === 1) await hold
      return '收到'
    },
    { makeCatalog }
  )
  t.after(unblock)
  await configure()
  const phone = await invite(true)
  await phone.pair()
  const { id } = await own('private', { engine: 'Codex', model: 'one', question: '开始' })
  const client = () => phoneQueueClient(phone, id)
  const key = 'thread:' + id
  await own('draft-files', { key, add: [{ type: 'text', name: 'desktop-only.txt', data: '独立附件正文' }] })
  const file = (await own('state')).draftFiles[key][0]
  await own('queue', { id, action: 'add', text: '旧排队', fileIds: [file.id] })
  await own('save-draft', { key, text: '未发送草稿' })
  const first = await client(),
    entry = first.queue.items[0]
  assert.equal(entry.attachments, 1)
  assert.doesNotMatch(JSON.stringify(first.queue), /desktop-only|独立附件正文|未发送草稿/)
  assert.ok(!(await first.call('begin-edit', { item: entry.id })).error)
  const active = await client()
  const edit = await active.call('edit', {
    item: entry.id,
    editId: active.queue.items[0].editId,
    question: '带附件',
    fileIds: ['bogus'],
  })
  assert.ok(!edit.error)
  const q = await client()
  const menu = await phone.call({ id, op: 'models', at: q.at })
  const choice = menu.models.options.find((r) => r.model === 'two').key
  const bad = await q.call('add', { question: '不在列表', choice: 'invalid' })
  assert.equal(bad.status, 409)
  const add = await q.call('add', { question: '切换模型', choice, effort: 'high', serviceTier: 'priority' })
  assert.ok(!add.error, add.error)
  unblock()
  await until(() => tasks.length === 3)
  assert.match(tasks[1].prompt, /独立附件正文/)
  assert.equal(tasks[1].model, 'one')
  assert.equal(tasks[2].model, 'two')
  assert.equal(tasks[2].tier, 'priority')
  assert.equal(tasks[2].effort, 'high')
  const state = await own('state')
  assert.equal(state.drafts[key], '未发送草稿')
  assert.equal(state.threads.find((t) => t.id === id).pairs[1].attachments[0].id, file.id)
})

test('phone queue: revocation while the deferred configuration is loading stops dispatch before the runner', async (t) => {
  let finish,
    unlock,
    loading = false,
    turns = 0
  const held = new Promise((r) => {
    finish = r
  })
  const blocked = new Promise((r) => {
    unlock = r
  })
  const { own, configure, invite } = await setup(
    t,
    async () => {
      turns++
      await held
      return 'done'
    },
    {
      makeCatalog: () => ({
        list: async () => [],
        select: async (name, id = 'default', model = '') => {
          if (turns) {
            loading = true
            await blocked
          }
          return { id, label: name, model }
        },
      }),
    }
  )
  t.after(() => {
    finish()
    unlock()
  })
  await configure()
  const phone = await invite(true)
  await phone.pair()
  const { id } = await own('private', { engine: 'Codex', question: 'start' })
  const action = await phoneQueueClient(phone, id)
  assert.equal((await action.call('add', { question: 'must pause' })).error, undefined)
  finish()
  await until(() => loading)
  await own('revoke', { id: phone.id })
  unlock()
  const thread = await until(async () => {
    const record = (await own('state')).threads.find((t) => t.id === id)
    return record.paused && record
  })
  assert.equal(turns, 1)
  assert.equal(thread.queue.length, 1)
  await own('queue', { id, action: 'resume', item: thread.queue[0].id, text: 'must pause' })
  await until(() => turns === 2)
})
