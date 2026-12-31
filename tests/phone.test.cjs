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
  const opt = {
    dir,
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
  async function invite() {
    const data = await own('phone-invite', { name: '我的 iPhone' })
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
    dir,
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
