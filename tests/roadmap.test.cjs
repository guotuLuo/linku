require('./isolated-homes.cjs')
const { test } = require('node:test')
const assert = require('node:assert/strict')
const os = require('node:os')
const path = require('node:path')
const fs = require('node:fs')
const { start } = require('../build/host/server.js')
const { engines } = require('../build/host/agents.js')

async function fixture(t, run = async (_spec, name) => '测试回显 ' + name, extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bb-test-'))
  const options = {
    dir,
    environment: {},
    installed: Object.fromEntries(engines.map((x) => [x, true])),
    runner: run,
    ...extra,
  }
  let server = await start(options)
  t.after(() => {
    server.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  async function send(token, name, body = {}, extra = {}) {
    const r = await fetch(server.origin + '/api/' + name, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token, ...extra },
      body: JSON.stringify(body),
    })
    const result = await r.json()
    if (!r.ok) throw Error('HTTP ' + r.status + ' ' + result.error)
    return result
  }
  const user =
    (token) =>
    (...args) =>
      send(token, ...args)
  const own = (...args) => send(server.url.split('#key=')[1], ...args)
  async function pair(role, name) {
    const { url } = await own('pair', { name, role })
    const code = url.split('#pair=')[1]
    const { token } = await send('', 'claim', { code })
    await assert.rejects(send('', 'claim', { code }), /401/)
    return user(token)
  }
  return {
    own,
    pair,
    send,
    dir,
    blocker: () => server.updateBlocker(),
    restart: async (change) => {
      server.close()
      if (change) {
        const file = path.join(dir, 'workspace.json')
        const data = JSON.parse(fs.readFileSync(file, 'utf8'))
        change(data)
        fs.writeFileSync(file, JSON.stringify(data))
      }
      server = await start(options)
    },
  }
}

const { execFileSync } = require('node:child_process')
const { setTimeout: delay } = require('node:timers/promises')
const http = require('node:http')
const crypto = require('node:crypto')
const { active } = require('../build/host/sharing.js')
function tmp(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bb-v1-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  return root
}
async function until(check, timeout = 6000) {
  const start = Date.now()
  do {
    const v = await check()
    if (v) return v
    await delay(35)
  } while (Date.now() - start < timeout)
  throw Error('timeout: ' + check)
}
const plain = { engine: 'Codex', question: '测试' }
const share = {
  title: '基金助手',
  engine: 'DSH',
  about: '客服服务',
  category: 'own',
  team: true,
  support: true,
  auto: false,
  qa: [['基金怎么查', '查看基金页面']],
}
const getThread = async (own, id) => (await own('state')).threads.find((t) => t.id === id)

const sampleText = {
  name: '计算示例.groovy',
  type: 'text',
  data: 'def evaluate(data){ return data.value }\r\n'.repeat(235) + '完整保留 🔍\n',
}
const sampleImage = { name: '屏幕.png', type: 'image/png', data: 'data:image/png;base64,iVBORw0KGgo=' }
const free = 'project:free'

test('desktop updates defer to active jobs, queued messages, unsent drafts and attachments', async (t) => {
  let finish
  const { own, blocker } = await fixture(t, async () => new Promise((resolve) => (finish = resolve)))
  assert.equal(blocker(), undefined)
  await own('save-draft', { key: free, text: '输入中' })
  assert.match(blocker(), /1 份草稿/)
  await own('draft-files', { key: free, add: [sampleImage] })
  await own('save-draft', { key: free, text: '' })
  assert.match(blocker(), /1 份草稿/)
  const [image] = (await own('state')).draftFiles[free]
  await own('draft-files', { key: free, remove: image.id })
  assert.equal(blocker(), undefined)
  const { id } = await own('private', plain)
  await until(() => finish)
  assert.match(blocker(), /任务/)
  await own('queue', { id, action: 'add', text: '暂存' })
  const item = (await getThread(own, id)).queue[0].id
  await own('queue', { id, action: 'begin-edit', item, text: '暂存' })
  finish('done')
  await until(() => /排队/.test(blocker()))
  assert.equal((await getThread(own, id)).pairs.length, 1)
})

test('Recent preserves native sessions, keeps the selected folder out of projects and runs a queue in order', async (t) => {
  const desktopDir = fs.realpathSync.native(tmp(t))
  const picked = fs.realpathSync.native(tmp(t))
  const calls = []
  const gate = Promise.withResolvers()
  const { own, restart, pair } = await fixture(
    t,
    async (_, engine, input, signal, opts) => {
      calls.push({ input, opts })
      if (!opts.dshSession.existing)
        opts.dshSession.bind({ id: 'fixture-session', scope: 'same', storage: 'local' })
      if (input.startsWith('hold')) await gate.promise
      return 'ok'
    },
    { desktopDir, chooseDirectory: async () => picked }
  )
  const ask = { engine: 'DSH', question: 'first' }
  const { id } = await own('private', ask)
  const done = () => until(async () => (await getThread(own, id)).pairs.at(-1)?.status === 'done')
  await done()
  await restart()
  const edit = { ...ask, id, write: true, recentFolder: 'default' }
  const folder = path.join(desktopDir, 'linku')
  assert.equal(fs.existsSync(folder), false)
  await assert.rejects(own('private', { ...edit, recentFolder: picked }), /403/)
  await own('private', { ...edit, question: 'hold' })
  assert.equal(fs.statSync(folder).isDirectory(), true)
  const queued = { action: 'add', id, text: 'queued', write: true, recentFolder: 'default' }
  await assert.rejects(own('queue', { ...queued, recentFolder: 'desktop' }), /403/)
  await own('queue', queued)
  await assert.rejects(own('recent-folder', { id, target: 'desktop' }), /409/)
  gate.resolve()
  await until(async () => calls.length === 3)
  await done()
  for (const { input, opts } of calls.slice(1)) {
    assert.equal(opts.recentDir, folder)
    assert.equal(opts.write, true)
    assert.equal(opts.project, undefined)
    assert.ok(input.includes(JSON.stringify(folder)))
    assert.match(input, /本轮已允许使用终端/)
    assert.doesNotMatch(input, /不要使用终端/)
    assert.equal(opts.disablePowerShell, false)
    assert.equal(opts.dshSession.existing.id, 'fixture-session')
    assert.equal(opts.dshSession.chatOnly, true)
  }
  await own('recent-folder', { id, target: 'pick' })
  const choice = (await getThread(own, id)).recentFolder
  assert.equal(choice.dir, picked)
  await assert.rejects(own('private', edit), /403/)
  await assert.rejects(own('private', { ...edit, id: undefined, recentFolder: choice.id }), /403/)
  await own('update-thread', { id, dshPowerShell: false })
  await own('private', { ...edit, recentFolder: choice.id })
  await done()
  assert.equal(calls.at(-1).opts.recentDir, picked)
  assert.equal(calls.at(-1).opts.disablePowerShell, true)
  assert.match(calls.at(-1).input, /已暂停 PowerShell/)
  await own('update-thread', { id, dshPowerShell: true })
  await own('recent-folder', { id, target: 'desktop' })
  await own('private', { ...edit, recentFolder: 'desktop' })
  await done()
  assert.equal(calls.at(-1).opts.recentDir, desktopDir)
  const mobile = await pair('mobile', 'phone')
  assert.equal((await mobile('state')).recentFolders, undefined)
  await assert.rejects(mobile('recent-folder', { id, target: 'desktop' }), /403/)
  await assert.rejects(mobile('private', { ...edit, recentFolder: 'desktop' }), /403/)
  await own('recent-folder', { id, target: 'read' })
  await restart()
  assert.equal((await getThread(own, id)).recentFolder, null)
  await assert.rejects(own('private', edit), /403/)
  await own('private', { ...ask, id })
  await done()
  assert.equal(calls.at(-1).opts.recentDir, undefined)
  assert.equal(calls.at(-1).opts.disablePowerShell, true)
  assert.equal(calls.at(-1).opts.write, false)
  const state = await own('state')
  assert.equal(state.projects.length, 0)
  assert.equal(state.lastProjectId, undefined)
  assert.equal(state.threads.length, 1)
  assert.equal(state.threads[0].projectId, undefined)
  assert.equal(state.threads[0].pairs.length, 6)
})

test('Recent avoids a desktop checkout, rejects replaced folders and respects writes policy', async (t) => {
  const desktopDir = fs.realpathSync.native(tmp(t))
  const source = path.join(desktopDir, process.platform === 'win32' ? 'Linku' : 'linku')
  fs.mkdirSync(path.join(source, '.git'), { recursive: true })
  const other = fs.realpathSync.native(tmp(t))
  const folder = path.join(desktopDir, 'linku 文件')
  const { own } = await fixture(t, undefined, { desktopDir, chooseDirectory: async () => null })
  assert.equal((await own('state')).recentFolders[0].dir, folder)
  await own('recent-folder', { target: 'read' })
  await own('recent-folder', { target: 'pick' })
  const { id } = await own('private', { ...plain, recentFolder: 'read' })
  await until(async () => (await getThread(own, id)).pairs.at(-1)?.status === 'done')
  assert.equal((await getThread(own, id)).recentFolder, null)
  assert.equal((await own('state')).recentDraft, undefined)
  fs.symlinkSync(other, folder, 'junction')
  await assert.rejects(own('private', { ...plain, write: true, recentFolder: 'default' }), /422/)
  assert.deepEqual(fs.readdirSync(source), ['.git'])
  assert.deepEqual(fs.readdirSync(other), [])
  const policy = path.join(other, 'policy.json')
  fs.writeFileSync(policy, JSON.stringify({ writes: false }))
  const restricted = await fixture(t, undefined, {
    desktopDir,
    environment: { BULLBEAR_POLICY_FILE: policy },
  })
  assert.equal((await restricted.own('state')).recentFolders, undefined)
  await assert.rejects(restricted.own('recent-folder', { target: 'desktop' }), /403/)
  await assert.rejects(restricted.own('private', { ...plain, write: true, recentFolder: 'default' }), /403/)
})

test('OpenCode resumes only a matching host-bound session after restart and never duplicates its prompt', async (t) => {
  const root = tmp(t)
  const script = path.join(root, 'runner.cjs')
  const log = path.join(root, 'events.jsonl')
  fs.writeFileSync(
    script,
    [
      "const fs=require('node:fs')",
      'const args=process.argv.slice(2)',
      'const permission=JSON.parse(process.env.OPENCODE_CONFIG_CONTENT).permission',
      "const prompt=fs.readFileSync(0,'utf8')",
      'fs.appendFileSync(' +
        JSON.stringify(log) +
        ",JSON.stringify({args,prompt,permission,cwd:process.cwd()})+'\\n')",
      "console.log(JSON.stringify({type:'text',sessionID:'ses_bullbearFixture',part:{text:'fixture-reply'}}))",
    ].join('\n')
  )
  const { run } = require('../build/host/agents.js')
  const desktopDir = fs.realpathSync.native(tmp(t))
  const { own, restart } = await fixture(
    t,
    (_, name, input, signal, options) =>
      run({ exe: process.execPath, prefix: [script] }, name, input, signal, options),
    { desktopDir }
  )
  const ask = { engine: 'OpenCode', question: 'first fixture', openSession: { id: 'ses_foreign' } }
  const { id } = await own('private', ask)
  const done = async () =>
    until(async () => {
      const thread = await getThread(own, id)
      if (thread.pairs.at(-1).status !== 'busy') {
        assert.equal(thread.pairs.at(-1).a, 'fixture-reply')
        return thread
      }
    })
  assert.equal((await done()).openSession.id, 'ses_bullbearFixture')
  await restart()
  await own('private', { ...ask, id, question: 'second fixture', write: true, recentFolder: 'default' })
  await done()
  await own('private', { ...ask, id, question: 'single fixture', context: false })
  await done()
  const calls = fs
    .readFileSync(log, 'utf8')
    .trim()
    .split('\n')
    .map((v) => JSON.parse(v))
  assert.ok(!calls[0].args.includes('--session'))
  assert.equal(calls[1].args[calls[1].args.indexOf('--session') + 1], 'ses_bullbearFixture')
  assert.doesNotMatch(calls[1].prompt, /fixture-reply|first fixture/)
  assert.ok(!calls[2].args.includes('--session'))
  const folder = path.join(desktopDir, 'linku').replaceAll('\\', '/')
  assert.equal(calls[0].cwd, calls[1].cwd)
  assert.equal(calls[0].permission.external_directory, 'deny')
  assert.equal(calls[1].permission.external_directory[folder + '/**'], 'allow')
  assert.equal(calls[1].permission.external_directory['*'], 'deny')
  assert.equal(calls[1].permission.edit, 'allow')
  assert.equal(calls[1].permission.bash, 'deny')
  assert.ok(calls[1].args.includes('build'))
  assert.equal(calls[2].permission.external_directory, 'deny')
  assert.ok(calls[2].args.includes('plan'))
})

test('Codex compact is owner-only, uses the existing session, and leaves transcript intact', async (t) => {
  const requests = []
  const { own, pair } = await fixture(t, async (_, name, input, signal, { session: s }) => {
    requests.push({ input, id: s?.existing?.id, compact: s?.compact })
    if (!s?.existing) s.bind({ id: 'native-fixture', scope: 'config', storage: 'local' })
    return s.compact ? '' : '原回答'
  })
  const { id } = await own('private', plain)
  await until(async () => (await getThread(own, id)).pairs[0].status === 'done')
  const req = { id, sessionId: 'native-fixture' }
  const mobile = await pair('mobile', '客户端')
  await assert.rejects(mobile('compact', req), /403/)
  await assert.rejects(own('compact', { ...req, sessionId: 'another' }), /409/)
  await own('compact', req)
  assert.equal(requests.length, 2)
  assert.deepEqual(requests[1], { input: '', id: req.sessionId, compact: true })
  const thread = await getThread(own, id)
  assert.equal(thread.pairs.length, 1)
  assert.equal(thread.pairs[0].a, '原回答')
  assert.equal(thread.pairs[0].compacted, true)
})

test('project memory is explicit, config-bound and private. A handoff does not copy the source session or permissions', async (t) => {
  const root = tmp(t),
    prompts = []
  const { own, pair, restart } = await fixture(
    t,
    async (_, engine, input, signal, options) => {
      prompts.push(input)
      if (options.session && !options.session.existing)
        options.session.bind({ id: 'native-one', scope: 'config', storage: 'local' })
      return '已处理'
    },
    { chooseDirectory: async () => root }
  )
  const { id: projectId } = await own('add-project')
  const { id } = await own('private', { ...plain, projectId })
  const done = async (id) => until(async () => (await getThread(own, id)).pairs.at(-1).status === 'done')
  await done(id)
  const { configId } = await getThread(own, id)
  const note = { text: 'OWNER_CONTEXT', enabled: true, engine: 'Codex', configId }
  const items = [
    note,
    { ...note, configId: 'other', text: 'OTHER_CONFIG' },
    { ...note, enabled: false, text: 'PAUSED_CONTEXT' },
  ]
  await own('memories', { items, projectId })
  await own('snippets', { items: [{ name: 'example', text: 'LOCAL_EXAMPLE' }] })
  await restart()
  const phone = await pair('mobile', '手机')
  await assert.rejects(phone('memories', { projectId, items: [] }), /403/)
  assert.doesNotMatch(JSON.stringify(await phone('state')), /OWNER_CONTEXT|LOCAL_EXAMPLE/)
  await own('private', { ...plain, id })
  await done(id)
  assert.match(prompts[1], /OWNER_CONTEXT/)
  assert.doesNotMatch(prompts[1], /PAUSED_CONTEXT|OTHER_CONFIG|LOCAL_EXAMPLE/)
  await own('private', { ...plain, id, context: false })
  await done(id)
  assert.doesNotMatch(prompts[2], /OWNER_CONTEXT/)
  const transfer = await own('handoff', { id, projectId, engine: 'DSH', confirm: true, text: '仅草稿' })
  const draft = await getThread(own, transfer.id)
  assert.equal(prompts.length, 3)
  assert.equal(draft.projectId, projectId)
  assert.equal(draft.codexSession, undefined)
  assert.equal(draft.pairs.length, 0)
  assert.equal((await own('state')).drafts['thread:' + draft.id], '仅草稿')
  await assert.rejects(own('private', { engine: 'DSH', id: draft.id, write: true, question: '写入' }))
  await own('private', { engine: 'DSH', id: draft.id, question: '查看' })
  await done(draft.id)
  assert.doesNotMatch(prompts[3], /OWNER_CONTEXT/)
})

test('save and hunk decisions keep BOM, line endings, independent edits and stale-file checks', async (t) => {
  const root = tmp(t),
    relative = 'index.ts',
    file = path.join(root, relative)
  const original = '\ufeff' + Array.from({ length: 54 }, (_, i) => 'line ' + i).join('\r\n')
  fs.writeFileSync(file, original)
  const { own, pair, restart } = await fixture(
    t,
    async () => {
      fs.writeFileSync(
        file,
        original
          .replace('line 1\r', 'line 1.5\r\nline 1\r')
          .replace('line 25', 'middle')
          .replace('line 53', 'end')
      )
      return 'ok'
    },
    { chooseDirectory: async () => root }
  )
  const { id: projectId } = await own('add-project')
  const mobile = await pair('mobile', '手机')
  const read = () => own('project-files', { projectId, relative })
  const save = {
    projectId,
    relative,
    revision: (await read()).revision,
    text: original.slice(1).replaceAll('\r\n', '\n').replace('line 0', 'line zero'),
  }
  assert.ok(save.revision)
  await assert.rejects(mobile('save-file', save), /403/)
  const updated = await own('save-file', save)
  assert.equal(fs.readFileSync(file, 'utf8'), original.replace('line 0', 'line zero'))
  await assert.rejects(own('save-file', save), /409/)
  await assert.rejects(own('save-file', { ...save, relative: '../index.ts' }))
  const linked = path.join(root, 'linked.ts')
  fs.linkSync(file, linked)
  await assert.rejects(own('save-file', { ...save, revision: updated.revision }), /409/)
  fs.unlinkSync(linked)
  await own('save-file', { ...save, text: original, revision: updated.revision })
  const { id } = await own('private', { ...plain, projectId, write: true, confirmWrite: projectId })
  const { id: confirm } = await until(async () => (await getThread(own, id)).pairs[0].review)
  const choose = (hunk, action = 'reject') =>
    own('review', { id, index: 0, confirm, decision: { file: relative, hunk, action } })
  await choose(1, 'accept')
  await choose(0)
  await assert.rejects(choose(0))
  await restart()
  const current = fs.readFileSync(file, 'utf8')
  fs.appendFileSync(file, ' extra')
  await assert.rejects(choose(2), /再次修改/)
  assert.equal(fs.readFileSync(file, 'utf8'), current + ' extra')
  fs.writeFileSync(file, current)
  await choose(2)
  assert.equal(fs.readFileSync(file, 'utf8'), original.replace('line 25', 'middle'))
  await assert.rejects(own('review', { id, index: 0, confirm, restore: [relative] }))
})

test('attachments survive restart, reach only the selected engine and are removed with their private source', async (t) => {
  const calls = []
  const { own, pair, dir, restart } = await fixture(t, async (_, engine, prompt, signal, options) => {
    calls.push({ engine, prompt, images: options.images })
    return '完成'
  })
  await own('draft-files', { key: free, add: [sampleText, sampleImage] })
  await restart()
  const draft = (await own('state')).draftFiles[free]
  const fileIds = draft.map((f) => f.id)
  assert.equal(draft[0].chars, sampleText.data.length)
  assert.equal((await own('attachment', { id: fileIds[0] })).data, sampleText.data)
  assert.equal((await own('attachment', { id: fileIds[1] })).data, sampleImage.data)
  await assert.rejects(own('private', { ...plain, fileIds: [fileIds[1]] }), /409/)
  await assert.rejects(
    own('private', { engine: 'DSH', question: '测试', fileIds: [...fileIds].reverse() }),
    /409/
  )
  assert.equal(calls.length, 0)
  const phone = await pair('mobile', 'file-check')
  assert.ok(!(await phone('state')).draftFiles)
  await assert.rejects(phone('attachment', { id: fileIds[0] }), /403/)
  await assert.rejects(own('attachment', { id: fileIds[0] }, { 'X-Preview': 'support' }), /403/)
  await assert.rejects(phone('draft-files', { key: free, remove: fileIds[0] }), /403/)
  const { id } = await own('private', { ...plain, fileIds })
  await until(async () => (await getThread(own, id)).pairs[0].status === 'done')
  assert.equal(calls[0].engine, 'Codex')
  assert.ok(calls[0].prompt.includes(sampleText.data))
  assert.equal(calls[0].images[0], sampleImage.data)
  assert.equal((await own('state')).draftFiles[free], undefined)
  assert.doesNotMatch(fs.readFileSync(path.join(dir, 'workspace.json'), 'utf8'), /完整保留|iVBOR/)
  assert.doesNotMatch(JSON.stringify(await phone('state')), /计算示例|屏幕.png|iVBOR|完整保留/)
  await restart()
  assert.deepEqual((await getThread(own, id)).pairs[0].attachments, draft)
  assert.equal((await own('attachment', { id: fileIds[0] })).data, sampleText.data)
  const fork = await own('fork', { id, index: 0 })
  assert.equal((await getThread(own, fork.id)).pairs[0].attachments, undefined)
  await own('draft-files', { key: 'thread:' + id, add: [sampleText] })
  await own('remove-thread', { id })
  assert.deepEqual(fs.readdirSync(path.join(dir, 'attachments')), [])
  await assert.rejects(own('attachment', { id: fileIds[0] }), /404/)
})
for (const engine of ['OpenCode', 'DSH'])
  test(
    engine + ' queued files follow the message through cancel, edit, automatic dispatch and retry',
    async (t) => {
      const calls = []
      const { own, dir } = await fixture(
        t,
        async (_, engine, prompt, signal, options) =>
          new Promise((ok, bad) => {
            calls.push({ ok, bad, prompt, images: options.images })
            options.registerSteer(async () => {
              throw Error('must not steer files')
            })
          })
      )
      const { id } = await own('private', { ...plain, engine })
      const key = 'thread:' + id
      const queue = (action, body = {}) => own('queue', { id, action, ...body })
      const read = () => getThread(own, id)
      const top = async () => (await read()).queue[0]
      await own('draft-files', { key, add: [sampleText] })
      const [text] = (await own('state')).draftFiles[key]
      await queue('add', { text: '排队检查', fileIds: [text.id] })
      const row = { text: '排队检查', item: (await top()).id }
      await assert.rejects(queue('steer', { ...row, previousAt: (await read()).pairs[0].at }), /409/)
      await queue('begin-edit', row)
      const editId = (await top()).edit.id
      await own('draft-files', { key: 'queue:' + editId, remove: text.id })
      await own('draft-files', { key: 'queue:' + editId, add: [sampleImage] })
      await queue('cancel-edit', { ...row, editId })
      assert.deepEqual((await top()).attachments, [text])
      assert.equal(fs.readdirSync(path.join(dir, 'attachments')).length, 1)
      await queue('begin-edit', row)
      const next = (await top()).edit.id
      await own('draft-files', { key: 'queue:' + next, add: [sampleImage] })
      const files = (await top()).edit.attachments
      await queue('edit', { ...row, text: '排队检查更新版', editId: next, fileIds: files.map((f) => f.id) })
      await own('draft-files', { key, add: [{ ...sampleText, data: '留在普通草稿' }] })
      calls[0].ok('好')
      await until(() => calls.length === 2)
      assert.ok(calls[1].prompt.includes(sampleText.data))
      assert.ok(!calls[1].prompt.includes('留在普通草稿'))
      assert.deepEqual(calls[1].images, [sampleImage.data])
      calls[1].bad(Error('失败测试'))
      await until(async () => (await read()).pairs[1].status === 'error')
      const last = (await read()).pairs.at(-1)
      await own('private', { engine, id, retry: true, previousAt: last.at })
      assert.equal(calls[2].prompt, calls[1].prompt)
      assert.deepEqual(calls[2].images, calls[1].images)
      calls[2].ok('好')
      await until(async () => (await read()).pairs.at(-1).status === 'done')
      assert.equal((await own('state')).draftFiles[key].length, 1)
      assert.equal((await read()).pairs.length, 2)
    }
  )
test('long text reaches DSH once, missing data never produces a partial request', async (t) => {
  const inputs = []
  const { own, dir } = await fixture(t, async (_, engine, prompt) => {
    inputs.push(prompt)
    return '已处理'
  })
  const add = async (key, data) => {
    await own('draft-files', { key, add: [{ ...sampleText, data }] })
    return (await own('state')).draftFiles[key].map((f) => f.id)
  }
  const text = 'A'.repeat(127998) + '尾部'
  const fileIds = await add(free, text)
  const { id } = await own('private', { engine: 'DSH', question: '文件内容', fileIds })
  await until(async () => (await getThread(own, id)).pairs[0].status === 'done')
  assert.ok(inputs[0].includes(text))
  const key = 'thread:' + id
  const second = await add(key, '不能静默遗漏')
  const filename = fs.readdirSync(path.join(dir, 'attachments')).find((n) => n.startsWith(second[0]))
  fs.unlinkSync(path.join(dir, 'attachments', filename))
  await assert.rejects(own('private', { engine: 'DSH', question: '继续', id, fileIds: second }), /404/)
  assert.equal(inputs.length, 1)
  assert.equal((await getThread(own, id)).pairs.length, 1)
  await own('draft-files', { key, remove: second[0] })
})
test('invalid file batches fail atomically and host cannot request a path', async (t) => {
  const { own } = await fixture(t)
  await own('draft-files', { key: free, add: [sampleText] })
  const [file] = (await own('state')).draftFiles[free]
  for (const add of [
    [{ ...sampleText, name: '../outside' }],
    [{ ...sampleText, name: 'auth.json' }],
    [sampleText, { ...sampleText, data: 'a\0b' }],
    [{ ...sampleImage, data: 'data:image/png;base64,WA==' }],
    Array(5).fill(sampleImage),
    Array(8).fill(sampleText),
    [{ ...sampleText, data: 'a'.repeat(128000) }],
  ]) {
    await assert.rejects(own('draft-files', { key: free, add }), /422/)
  }
  await assert.rejects(own('attachment', { id: '../workspace.json' }), /404/)
  await assert.rejects(own('draft-files', { key: 'thread:not-found', add: [sampleText] }), /409/)
  assert.deepEqual((await own('state')).draftFiles[free], [file])
})

test('0.5 edit queue and steer independently, retain drafts, fork sanitized snapshots and isolate handoffs', async (t) => {
  let release, additional
  const hold = new Promise((r) => (release = r))
  const calls = []
  const { own, dir, pair, restart } = await fixture(t, async (_, name, prompt, signal, options) => {
    calls.push({ name, prompt, images: options.images })
    if (calls.length === 1) {
      options.registerSteer(async (v) => {
        additional = v
      })
      await hold
    }
    return '回答'
  })
  const phone = await pair('mobile', '手机')
  const img = 'data:image/png;base64,iVBORw0KGgo='
  const { id } = await own('private', { ...plain, images: [img] })
  assert.equal(calls[0].images[0], img)
  await own('queue', { id, action: 'steer', text: '补充' })
  assert.equal(additional, '补充')
  await own('queue', { id, action: 'add', text: '排队' })
  const item = (await getThread(own, id)).queue[0].id
  await own('queue', { id, action: 'edit', item, text: '修改后' })
  await assert.rejects(phone('queue', { id, action: 'remove', item }), /403/)
  release()
  await until(async () => (await getThread(own, id)).pairs[1]?.status === 'done')
  assert.match(calls[1].prompt, /修改后/)
  const fork = await own('fork', { id, index: 0, side: true })
  const copy = await getThread(own, fork.id)
  assert.equal(copy.pairs.length, 1)
  assert.equal(copy.pairs[0].inherited, true)
  assert.equal(copy.codexSession, undefined)
  const move = await own('handoff', { id, engine: 'OpenCode', confirm: true, text: '仅这条' })
  assert.equal(calls.length, 2)
  await own('save-draft', { key: 'thread:' + id, text: '另一个草稿' })
  await restart()
  assert.equal((await own('state')).drafts['thread:' + move.id], '仅这条')
  assert.equal((await own('state')).drafts['thread:' + id], '另一个草稿')
  assert.equal((await phone('state')).threads.length, 1)
  assert.doesNotMatch(fs.readFileSync(path.join(dir, 'workspace.json'), 'utf8'), /iVBOR/)
  assert.equal((await getThread(own, id)).pairs[0].steers[0], '补充')
  await own('remove-thread', { id: move.id })
  await own('save-draft', { key: 'thread:' + move.id, text: '关闭时迟到的草稿' })
  assert.equal((await own('state')).drafts['thread:' + move.id], undefined)
})
test('0.5 local Codex JSONL, DSH zstd, OpenCode SQLite imports do not read tool records or invoke runners', async (t) => {
  const root = tmp(t)
  const save = (key, value) => {
    const prev = process.env[key]
    process.env[key] = value
    t.after(() => {
      if (prev === undefined) delete process.env[key]
      else process.env[key] = prev
    })
  }
  for (const e of ['CODEX_HOME', 'DSH_HOME']) save(e, path.join(root, e))
  save('OPENCODE_DB', path.join(root, 'opencode.db'))
  const dump = (e, f, records) => {
    const base = path.join(root, e, 'sessions', 'test')
    fs.mkdirSync(base, { recursive: true })
    fs.writeFileSync(
      path.join(base, f),
      Buffer.concat(
        records.map((r) => {
          const data = Buffer.from(JSON.stringify(r) + '\n')
          return f.endsWith('.zstd') ? require('node:zlib').zstdCompressSync(data) : data
        })
      )
    )
  }
  dump('CODEX_HOME', 'session.jsonl', [
    { type: 'session_meta', payload: { id: 'abc', cwd: root } },
    ...['user', 'assistant', 'tool'].map((role) => ({
      type: 'response_item',
      payload: { role, type: 'message', content: [{ type: 'text', text: role }] },
    })),
  ])
  dump('DSH_HOME', 'session.v4.jsonl.zstd', [
    { type: 'session', id: 'abc', cwd: root },
    { type: 'user/message', data: { role: 'user', content: [{ type: 'text', text: 'user' }] } },
    {
      type: 'assistant/message',
      data: { message: { role: 'assistant', content: [{ type: 'text', text: 'assistant' }] } },
    },
  ])
  const db = new (require('node:sqlite').DatabaseSync)(process.env.OPENCODE_DB)
  db.exec(
    'CREATE TABLE session(id,title,directory,time_updated);CREATE TABLE message(id,session_id,data,time_created);CREATE TABLE part(message_id,data,time_created)'
  )
  db.prepare('INSERT INTO session VALUES (?,?,?,?)').run('abc', '对话', root, Date.now())
  for (const [idx, role] of ['user', 'assistant'].entries()) {
    db.prepare('INSERT INTO message VALUES (?,?,?,?)').run(idx, 'abc', JSON.stringify({ role }), idx)
    db.prepare('INSERT INTO part VALUES (?,?,?)').run(idx, JSON.stringify({ type: 'text', text: role }), idx)
  }
  db.close()
  const { own, pair } = await fixture(t, async () => {
    throw Error('unexpected invocation')
  })
  const phone = await pair('mobile', '手机')
  for (const engine of engines) {
    const { rows } = await own('history', { engine })
    assert.equal(rows.length, 1, engine)
    const { id } = await own('history', { engine, key: rows[0].key })
    assert.equal((await getThread(own, id)).pairs[0].a, 'assistant')
    assert.equal((await own('history', { engine, key: rows[0].key })).id, id)
    await assert.rejects(phone('history', { engine }), /403/)
  }
  assert.equal((await phone('state')).threads.length, 0)
})
test('0.6 plan, private files, selective undo, conflicts, Git and terminal are scoped to the chosen project', async (t) => {
  const root = tmp(t),
    p = path.join(root, '项目')
  fs.mkdirSync(p)
  const git = (...args) => execFileSync('git', args, { cwd: p, windowsHide: true, encoding: 'utf8' })
  git('init', '--quiet')
  git('config', 'core.autocrlf', 'false')
  git('config', 'user.email', 'local@example.invalid')
  git('config', 'user.name', 'linku test')
  const file = path.join(p, 'code.ts')
  fs.writeFileSync(file, 'initial\n')
  git('add', 'code.ts')
  git('commit', '-qm', 'init')
  const { own, dir, pair } = await fixture(
    t,
    async (_, name, input, signal, opts) => {
      if (opts.write) {
        fs.writeFileSync(file, 'edited\n')
        fs.writeFileSync(path.join(p, 'new.md'), 'draft\n')
        fs.writeFileSync(path.join(p, '.env'), 'ignored')
      } else assert.match(input, /仅做计划/)
      return '完成'
    },
    { chooseDirectory: async () => p }
  )
  const { id: projectId } = await own('add-project')
  const { id } = await own('private', { ...plain, write: true, plan: true, projectId })
  await until(async () => (await getThread(own, id)).pairs.at(-1).status === 'done')
  assert.equal(fs.readFileSync(file, 'utf8'), 'initial\n')
  await own('private', { ...plain, id, write: true, projectId, confirmWrite: projectId })
  const { id: confirm } = await until(async () => (await getThread(own, id)).pairs.at(-1).review)
  const view = await own('review', { id, index: 1 })
  assert.equal(view.total, 2)
  assert.ok(view.files.find((f) => f.name === 'code.ts').lines.includes('+edited'))
  const mobile = await pair('mobile', '手机')
  await assert.rejects(mobile('review', { id, index: 1 }), /403/)
  fs.writeFileSync(file, 'later\n')
  await assert.rejects(own('review', { id, index: 1, restore: ['new.md', 'code.ts'], confirm }), /再次修改/)
  assert.ok(fs.existsSync(path.join(p, 'new.md')))
  await own('review', { id, index: 1, restore: ['new.md'], confirm })
  assert.equal(fs.existsSync(path.join(p, 'new.md')), false)
  assert.equal(fs.readFileSync(file, 'utf8'), 'later\n')
  const op = (action, value) => own('git', { projectId, action, value, confirm: projectId })
  await op('stage', 'code.ts')
  await assert.rejects(op('branch', 'feature'), /先处理工作区/)
  await op('unstage', 'code.ts')
  assert.equal(git('diff', '--cached', '--name-only'), '')
  await op('stage', 'code.ts')
  await op('commit', 'test-commit')
  fs.unlinkSync(path.join(p, '.env'))
  const branch = git('branch', '--show-current').trim()
  await op('branch', 'feature')
  assert.equal(git('branch', '--show-current').trim(), 'feature')
  await op('switch', branch)
  const bare = path.join(root, 'remote.git')
  git('init', '--bare', '-q', bare)
  git('remote', 'add', 'origin', bare)
  git('config', 'push.default', 'current')
  await op('push')
  assert.equal(git('--git-dir=' + bare, 'rev-parse', 'refs/heads/' + branch), git('rev-parse', 'HEAD'))
  assert.equal(git('log', '-1', '--format=%s').trim(), 'test-commit')
  const tree = await op('worktree')
  assert.equal(
    fs.readFileSync(
      path.join((await own('state')).projects.find((x) => x.id === tree.id).dir, 'code.ts'),
      'utf8'
    ),
    'later\n'
  )
  await own('terminal', {
    projectId,
    action: 'send',
    confirm: projectId,
    command: process.platform === 'win32' ? 'Write-Output (13 + 18)' : 'echo $((13 + 18))',
  })
  await until(async () => (await own('terminal', { projectId, action: 'read' })).text.includes('31'))
  await own('terminal', { projectId, action: 'stop', confirm: projectId })
  await own('remove-thread', { id })
  assert.equal(fs.existsSync(path.join(dir, 'reviews', confirm + '.json')), false)
})
test('0.8 grants belong to one phone, bind approvals once and deny elevated continuation', async (t) => {
  const root = tmp(t),
    calls = []
  const { own, pair } = await fixture(
    t,
    async (_, name, input, signal, opts) => {
      calls.push(opts)
      if (opts.write)
        return (await opts.approve({ kind: 'file', detail: 'edit selected fixture' }))
          ? 'approved'
          : 'rejected'
      return 'read only'
    },
    { chooseDirectory: async () => root }
  )
  const phone = await pair('mobile', '手机'),
    second = await pair('mobile', '备机')
  const { id: projectId } = await own('add-project')
  const { id } = await own('private', { ...plain, write: true, projectId, confirmWrite: projectId })
  const device = (await own('state')).devices.find((d) => d.name === '手机').id
  assert.equal((await phone('state')).remote.tasks.length, 0)
  await own('remote-rights', { id: device, ids: [id], reply: true, approve: true })
  const task = (await phone('state')).remote.tasks[0]
  const approve = { id, action: 'decide', at: task.at, requestId: task.approval.requestId, allow: true }
  await assert.rejects(second('remote-action', approve), /403/)
  await phone('remote-action', approve)
  await assert.rejects(phone('remote-action', approve), /409/)
  await until(async () => (await getThread(own, id)).pairs[0].a === 'approved')
  await phone('remote-action', {
    id,
    at: task.at,
    action: 'reply',
    engine: 'DSH',
    write: true,
    confirmWrite: projectId,
    question: '补充',
  })
  assert.equal(calls[1].write, false)
  const view = await phone('state')
  assert.ok(!JSON.stringify(view.remote).includes(root))
  assert.equal((await second('state')).remote.tasks.length, 0)
  await own('remote-rights', { id: device, ids: [] })
  assert.equal((await phone('state')).remote.tasks.length, 0)
  await assert.rejects(phone('remote-action', approve), /403/)
  await assert.rejects(phone('push-subscribe', { subscription: { endpoint: 'http://127.0.0.1' } }), /422/)
  assert.equal((await phone('push-key')).key.length, 87)
  // No network calls: register a synthetic subscription only while no job runs.
  const push = {
    endpoint: 'https://web.push.apple.com/test-only',
    keys: { p256dh: 'A'.repeat(87), auth: 'B'.repeat(22) },
  }
  await phone('push-subscribe', { subscription: push })
  assert.ok(!JSON.stringify(await second('state')).includes(push.endpoint))
  await second('push-subscribe', { subscription: push })
  await second('push-subscribe', { subscription: null })
  await own('revoke', { id: device })
  await assert.rejects(phone('state'), /401/)
})
test('0.9 published knowledge, consent windows, revisions and transfer strip the old draft', async (t) => {
  const { own, pair } = await fixture(t)
  const employee = await pair('member', '同事'),
    cs = await pair('support', '客服')
  await own('agent', share)
  const a = (await own('state')).agents.at(-1)
  await own('publish', { agent: a.id, revision: 1, question: '查询方式', answer: '基金页面', confirm: true })
  await assert.rejects(
    own('publish', { agent: a.id, revision: 1, question: '无效', answer: '回答', confirm: true }),
    /409/
  )
  await assert.rejects(
    own('publish', { agent: a.id, revision: 2, question: '手机号', answer: '回答', confirm: true }),
    /422/
  )
  await employee('agent', { ...share, title: '转派助手', teamAuto: false })
  const b = (await employee('state')).agents.at(-1)
  const { id } = await cs('ask', { agent: a.id, question: '查询方式' })
  assert.equal((await own('state')).tickets[0].draft, '基金页面')
  await own('transfer', { id, revision: 1, agent: b.id, targetRevision: 1 })
  const tkt = (await employee('state')).tickets[0]
  assert.equal(tkt.draft, '')
  assert.equal(tkt.question, '查询方式')
  await assert.rejects(own('respond', { id, revision: 2, reply: '无权限' }), /403/)
  await employee('respond', { id, revision: 2, reply: '人工答复' })
  assert.equal((await cs('state')).tickets[0].reply, '人工答复')
  await employee('agent', { ...share, agent: b.id, revision: 1, expiresAt: Date.now() - 1 })
  await assert.rejects(cs('ask', { agent: b.id, question: '过期' }), /403/)
  assert.equal(
    active({ hours: { weekdays: true, from: '20:00', to: '02:00' } }, new Date('2026-01-03T01:00:00')),
    true
  )
  assert.equal(
    active({ hours: { weekdays: true, from: '09:00', to: '18:00' } }, new Date('2026-01-03T10:00:00')),
    false
  )
})

test('1.0 SSO verifies audience, expiry, role and replay; policy applies to host too; logs redact content', async (t) => {
  const root = tmp(t),
    keys = path.join(root, 'keys.json'),
    policy = path.join(root, 'policy.json')
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  fs.writeFileSync(keys, JSON.stringify({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'test' }] }))
  fs.writeFileSync(
    policy,
    JSON.stringify({
      requireSSO: true,
      engines: ['DSH'],
      models: ['DSH:approved'],
      writes: false,
      allowCliDrafts: false,
      terminal: false,
      handoff: false,
      mobile: false,
    })
  )
  const { own, send, dir } = await fixture(t, undefined, {
    makeCatalog: () => ({ select: async (name, id = 'default', model = '') => ({ id, model, label: name }) }),
    environment: {
      BULLBEAR_POLICY_FILE: policy,
      BULLBEAR_SSO_ISSUER: 'https://issuer.invalid',
      BULLBEAR_SSO_AUDIENCE: 'desk',
      BULLBEAR_SSO_JWKS: keys,
    },
  })
  const { SignJWT } = await import('jose')
  const sign = (groups = ['bullbear-member'], aud = 'desk', expiry = '4m') =>
    new SignJWT({ groups, name: '成员' })
      .setProtectedHeader({ alg: 'ES256', kid: 'test' })
      .setIssuer('https://issuer.invalid')
      .setAudience(aud)
      .setSubject('fake-user')
      .setIssuedAt()
      .setJti(crypto.randomUUID())
      .setExpirationTime(expiry)
      .sign(privateKey)
  const login = (jwt) => send('', 'sso', {}, { 'x-bullbear-identity': jwt })
  assert.equal((await send('', 'auth-options')).sso, true)
  for (const token of [
    await sign(['other']),
    await sign(undefined, 'other'),
    await sign(undefined, 'desk', 1),
    await sign(['bullbear-member', 'bullbear-support']),
  ])
    await assert.rejects(login(token), /401/)
  const assertion = await sign(),
    first = await login(assertion)
  await assert.rejects(login(assertion), /401/)
  const one = await send(first.token, 'state')
  assert.equal(one.user.role, 'member')
  assert.equal((await send((await login(await sign())).token, 'state')).user.id, one.user.id)
  await assert.rejects(send(first.token, 'admin'), /403/)
  await send(first.token, 'logout')
  await assert.rejects(send(first.token, 'state'), /401/)
  await assert.rejects(own('pair', { name: 'test', role: 'member' }), /403/)
  await assert.rejects(own('private', plain), /403/)
  await assert.rejects(own('private', { ...plain, engine: 'DSH' }), /422/)
  await own('private', { engine: 'DSH', model: 'approved', question: 'private-text-fixture' })
  const report = await own('admin')
  assert.equal(report.policy.requireSSO, true)
  assert.ok(report.recent.some((x) => x.action === 'private' && x.status === 200))
  assert.ok(report.recent.some((x) => x.action === 'sso' && x.status === 401))
  const raw = fs.readFileSync(path.join(dir, 'audit.jsonl'), 'utf8')
  for (const v of [assertion, first.token, 'private-text-fixture', 'fake-user']) assert.ok(!raw.includes(v))
})
test('1.0 public inbox, internal drafting, approval, retries and revocation across repeated polls', async (t) => {
  let incoming = [],
    drafts = [],
    outputs = [],
    retries = 0,
    cli = 0
  const server = http.createServer(async (req, res) => {
    let raw = ''
    for await (const chunk of req) raw += chunk
    const data = JSON.parse(raw)
    if (req.headers.authorization !== 'Bearer ' + (req.url === '/internal' ? 'inner' : 'outside')) {
      res.writeHead(401)
      res.end()
      return
    }
    if (req.url === '/inbox/poll') return res.end(JSON.stringify({ messages: incoming }))
    if (req.url === '/internal') {
      drafts.push(data)
      return res.end(JSON.stringify({ choices: [{ message: { content: '模型草稿' } }] }))
    }
    if (req.url === '/inbox/reply') {
      if (data.id === '1' && !retries++) {
        res.writeHead(503)
        res.end()
        return
      }
      outputs.push(data)
      res.end('{}')
      return
    }
    res.writeHead(404)
    res.end()
  })
  await require('../build/host/loopback').listenLocal(server)
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  const origin = 'http://127.0.0.1:' + server.address().port
  const { own, dir, restart } = await fixture(
    t,
    async () => {
      cli++
      return 'unexpected'
    },
    {
      environment: {
        BULLBEAR_BRIDGE_URL: origin + '/inbox',
        BULLBEAR_BRIDGE_TOKEN: 'outside',
        BULLBEAR_DSH_TOKEN: 'inner',
        BULLBEAR_DSH_URL: origin + '/internal',
        BULLBEAR_DSH_MODEL: 'internal',
        BULLBEAR_POLL_MS: '1000',
      },
    }
  )
  await own('agent', { ...share, auto: true, internalDraft: true, keywords: '基金' })
  const a = (await own('state')).agents.at(-1)
  incoming = [
    { id: '1', question: '基金怎么查？' },
    { id: '2', question: '基金配置说明' },
    { id: '3', agent: a.id, question: '查询客户手机号 123456789' },
    { id: '4', question: '未分类' },
    { id: '5', question: '基金其他问题' },
  ]
  const ticket = await until(async () =>
    (await own('state')).tickets.find((t) => t.question === '基金配置说明' && t.draft)
  )
  assert.equal(ticket.state, 'pending')
  assert.equal(ticket.draft, '模型草稿')
  assert.equal(
    outputs.some((x) => x.id === '2'),
    false
  )
  await assert.rejects(own('draft', { id: ticket.id, revision: ticket.revision, engine: 'Codex' }), /403/)
  const previous = incoming
  incoming = []
  await own('respond', { id: ticket.id, revision: ticket.revision, reply: '已核对答复' })
  await until(() => outputs.length === 4)
  assert.deepEqual(
    outputs.find((x) => x.id === '2'),
    { id: '2', state: 'answered', reply: '已核对答复' }
  )
  assert.equal(outputs.find((x) => x.id === '1').reply, '查看基金页面')
  assert.equal(outputs.find((x) => x.id === '3').state, 'blocked')
  assert.equal(outputs.find((x) => x.id === '4').state, 'manual')
  assert.equal(cli, 0)
  assert.equal(drafts.length, 2)
  assert.ok(!JSON.stringify(drafts).includes('123456789'))
  assert.ok(!JSON.stringify(outputs).includes('模型草稿'))
  await own('agent', { ...share, agent: a.id, revision: 1, support: false })
  await until(() => outputs.length === 5)
  assert.equal(outputs.find((x) => x.id === '5').state, 'manual')
  // The fixture receives a reply before the bridge has persisted its receipt.
  // This restart tests a completed round trip, not a crash before acknowledgement.
  await until(async () => (await own('admin')).bridge.waiting === 0)
  incoming = previous
  await restart()
  await until(async () => (await own('admin')).bridge.last)
  assert.equal(outputs.length, 5)
  assert.equal((await own('state')).tickets.filter((t) => t.external).length, 4)
  assert.doesNotMatch(fs.readFileSync(path.join(dir, 'workspace.json'), 'utf8'), /123456789|outside|inner/)
})

test('the host can change only the matching idle project thread grant without submitting a message', async (t) => {
  const project = tmp(t),
    calls = []
  const { own, pair, restart } = await fixture(
    t,
    async (_, engine, input, signal, opts) => {
      calls.push(opts.write)
      return 'ok'
    },
    { chooseDirectory: async () => project }
  )
  const { id: projectId } = await own('add-project')
  const { id } = await own('private', { ...plain, projectId })
  const current = await getThread(own, id)
  const params = {
    id,
    engine: current.engine,
    configId: current.configId || 'default',
    confirmWrite: projectId,
  }
  const mobile = await pair('mobile', '测试手机')
  await assert.rejects(mobile('grant-session-edit', params), /403/)
  for (const wrong of [
    { confirmWrite: undefined },
    { confirmWrite: 'other' },
    { engine: 'DSH' },
    { configId: 'other' },
  ])
    await assert.rejects(own('grant-session-edit', { ...params, ...wrong }), /403/)
  assert.deepEqual((await own('state')).editGrants, [])
  await own('grant-session-edit', params)
  assert.deepEqual((await own('state')).editGrants, [id])
  assert.deepEqual(await getThread(own, id), current)
  assert.deepEqual(calls, [false])
  const request = { ...plain, id, projectId, write: true }
  await own('private', request)
  await own('revoke-edit', { id })
  await assert.rejects(own('private', request), /403/)
  await own('grant-session-edit', params)
  await own('private', { ...request, write: false, plan: true })
  assert.deepEqual((await own('state')).editGrants, [])
  await own('grant-session-edit', params)
  await restart()
  await assert.rejects(own('private', request), /403/)
  assert.deepEqual(calls, [false, true, false])
})

test('project editing grants belong to a live thread and never follow forks, mobile users, archive or restart', async (t) => {
  const project = tmp(t)
  const seen = []
  const { own, pair, restart, dir } = await fixture(
    t,
    async (_, engine, prompt, signal, opts) => {
      seen.push({ engine, write: opts.write })
      return 'ok'
    },
    { chooseDirectory: async () => project }
  )
  const { id: projectId } = await own('add-project')
  const mobile = await pair('mobile', '测试手机')
  for (const engine of engines) {
    const msg = { engine, projectId, question: '任务', write: true }
    const grant = { ...msg, confirmWrite: projectId, rememberWrite: true }
    await assert.rejects(own('private', { ...msg, rememberWrite: true }), /403/)
    await assert.rejects(own('private', { ...grant, plan: true }), /403/)
    const { id } = await own('private', grant)
    assert.deepEqual((await own('state')).editGrants, [id])
    assert.equal((await mobile('state')).editGrants, undefined)
    await assert.rejects(mobile('revoke-edit', { id }), /403/)
    await assert.rejects(mobile('private', { ...grant, id }), /403/)
    await assert.rejects(own('private', { ...msg, id, projectId: 'other' }), /409/)
    await assert.rejects(own('private', { ...msg, id, confirmWrite: 'other' }), /403/)
    await assert.rejects(own('private', msg), /403/)
    const branch = await own('fork', { id, index: 0, side: true })
    await assert.rejects(own('private', { ...msg, id: branch.id }), /403/)
    await own('private', { ...msg, id })
    assert.deepEqual(seen.at(-1), { engine, write: true })
    await own('revoke-edit', { id })
    await assert.rejects(own('private', { ...msg, id }), /403/)
    await own('private', { ...grant, id })
    await own('private', { ...msg, id, plan: true })
    assert.equal(seen.at(-1).write, false)
    await assert.rejects(own('private', { ...msg, id }), /403/)
    await own('private', { ...grant, id })
    await own('update-thread', { id, archived: true })
    await own('update-thread', { id, archived: false })
    await assert.rejects(own('private', { ...msg, id }), /403/)
    await own('private', { ...grant, id })
    assert.doesNotMatch(fs.readFileSync(path.join(dir, 'workspace.json'), 'utf8'), /editGrants|rememberWrite/)
    await restart()
    assert.deepEqual((await own('state')).editGrants, [])
    await assert.rejects(own('private', { ...msg, id }), /403/)
  }
})
test('queued project tasks honor session grants and pause after revocation, read-only downgrade is allowed', async (t) => {
  const project = tmp(t),
    calls = [],
    guided = []
  const { own } = await fixture(
    t,
    async (_, engine, input, signal, opts) => {
      opts.registerSteer(async (text) => {
        guided.push(text)
      })
      return new Promise((resolve) => calls.push({ write: opts.write, done: () => resolve('ok') }))
    },
    { chooseDirectory: async () => project }
  )
  const { id: projectId } = await own('add-project')
  const { id } = await own('private', { ...plain, projectId, write: true, confirmWrite: projectId })
  const enqueue = (text) => own('queue', { id, action: 'add', write: true, text })
  const params = {
    id,
    engine: 'Codex',
    confirmWrite: projectId,
    configId: (await getThread(own, id)).configId || 'default',
  }
  await assert.rejects(own('grant-session-edit', params), /409/)
  const steer = { id, action: 'steer', text: '补充', write: true }
  await assert.rejects(own('queue', { ...steer, write: false }), /409/)
  await assert.rejects(own('queue', { ...steer, plan: true }), /409/)
  await own('queue', steer)
  assert.deepEqual(guided, ['补充'])
  await enqueue('排队一')
  await enqueue('排队二')
  calls[0].done()
  await until(async () => (await getThread(own, id)).paused)
  assert.equal(calls.length, 1)
  await assert.rejects(own('grant-session-edit', params), /409/)
  assert.deepEqual((await own('state')).editGrants, [])
  const first = (await getThread(own, id)).queue[0].id
  const resume = { id, action: 'resume', item: first }
  await assert.rejects(own('queue', { ...resume, rememberWrite: true }), /403/)
  await own('queue', { ...resume, confirmWrite: projectId, rememberWrite: true })
  calls[1].done()
  await until(() => calls.length === 3)
  await enqueue('撤销后不能自动编辑')
  await own('revoke-edit', { id })
  calls[2].done()
  await until(async () => (await getThread(own, id)).paused)
  const next = (await getThread(own, id)).queue[0].id
  await assert.rejects(own('queue', { ...resume, item: next }), /403/)
  await own('queue', { ...resume, item: next, write: false })
  calls[3].done()
  await until(async () => !(await own('state')).running.length)
  assert.deepEqual(
    calls.map((c) => c.write),
    [true, true, true, false]
  )
})
test('queue moves follow item IDs and an edit holds only its own slot until save', async (t) => {
  const calls = []
  const { own, pair } = await fixture(
    t,
    async (_, engine, prompt) =>
      new Promise((resolve) => {
        calls.push({ done: () => resolve('ok') })
      })
  )
  const phone = await pair('mobile', 'queue')
  const { id } = await own('private', plain)
  const queue = (action, fields = {}) => own('queue', { id, action, ...fields })
  const read = () => getThread(own, id)
  for (const text of ['A', 'B', 'C', 'D']) await queue('add', { text })
  const [a, b, c, d] = (await read()).queue
  await queue('move', { item: c.id, target: a.id })
  await queue('move', { item: a.id, target: b.id })
  assert.deepEqual(
    (await read()).queue.map((x) => x.text),
    ['C', 'B', 'A', 'D']
  )
  await assert.rejects(queue('move', { item: c.id, target: 'missing' }), /409/)
  await assert.rejects(queue('cancel-edit', { item: b.id }), /409/)
  await assert.rejects(phone('queue', { id, action: 'move', item: c.id, target: a.id }), /403/)
  await queue('begin-edit', { item: b.id, text: 'B' })
  const editId = (await read()).queue[1].edit.id
  await assert.rejects(queue('begin-edit', { item: a.id, text: 'A' }), /409/)
  await assert.rejects(queue('remove', { item: b.id }), /409/)
  await assert.rejects(queue('edit', { item: b.id, text: '旧窗口' }), /409/)
  await own('save-draft', { key: 'thread:' + id, text: '普通草稿' })
  await own('save-draft', { key: 'queue:' + editId, text: '新草稿' })
  calls[0].done()
  await until(() => calls.length === 2)
  assert.equal((await read()).pairs[1].q, 'C')
  calls[1].done()
  await until(async () => (await read()).pairs.at(-1).status === 'done')
  assert.equal((await read()).queue[0].edit.text, '新草稿')
  assert.equal(calls.length, 2)
  await assert.rejects(queue('resume', { item: b.id }), /409/)
  await queue('edit', { item: b.id, editId, text: '改好\n第二行' })
  await until(() => calls.length === 3)
  assert.equal((await read()).pairs[2].q, '改好\n第二行')
  assert.deepEqual(
    (await read()).queue.map((x) => x.id),
    [a.id, d.id]
  )
  assert.equal((await own('state')).drafts['thread:' + id], '普通草稿')
  await queue('begin-edit', { item: a.id, text: 'A' })
  const another = (await read()).queue[0].edit.id
  await queue('cancel-edit', { item: a.id, editId: another })
  await own('save-draft', { key: 'queue:' + another, text: '过期内容' })
  await queue('begin-edit', { item: a.id, text: 'A' })
  const fresh = (await read()).queue[0].edit
  assert.equal(fresh.text, 'A')
  await assert.rejects(queue('edit', { item: a.id, editId: another, text: '过期内容' }), /409/)
  await queue('cancel-edit', { item: a.id, editId: fresh.id })
  calls[2].done()
  await until(() => calls.length === 4)
  calls[3].done()
  await until(() => calls.length === 5)
  calls[4].done()
  await until(async () => (await read()).pairs.at(-1).status === 'done')
  assert.deepEqual(
    (await read()).pairs.map((x) => x.q),
    ['测试', 'C', '改好\n第二行', 'A', 'D']
  )
})
test('queued steering is acknowledged once even if the running turn finishes first', async (t) => {
  const calls = [],
    steers = []
  let acknowledge
  const { own } = await fixture(
    t,
    async (_, engine, prompt, signal, options) =>
      new Promise((resolve) => {
        calls.push(() => resolve('完成'))
        options.registerSteer(
          (text) =>
            new Promise((ok) => {
              steers.push(text)
              acknowledge = ok
            })
        )
      })
  )
  const { id } = await own('private', plain)
  for (const text of ['A', 'B', 'C']) await own('queue', { id, action: 'add', text })
  const thread = await getThread(own, id)
  const request = { id, item: thread.queue[1].id, action: 'steer', text: 'B', previousAt: thread.pairs[0].at }
  await assert.rejects(own('queue', { ...request, previousAt: 0 }), /409/)
  await assert.rejects(own('queue', { ...request, text: '旧内容' }), /409/)
  const pending = own('queue', request)
  await until(() => acknowledge)
  await assert.rejects(own('queue', request), /409/)
  await assert.rejects(own('queue', { id, action: 'remove', item: request.item }), /409/)
  calls[0]()
  await until(async () => (await getThread(own, id)).pairs[0].status === 'done')
  assert.equal(calls.length, 1)
  acknowledge()
  await pending
  await until(() => calls.length === 2)
  assert.deepEqual(steers, ['B'])
  assert.deepEqual((await getThread(own, id)).pairs[0].steers, ['B'])
  calls[1]()
  await until(() => calls.length === 3)
  calls[2]()
  await until(async () => (await getThread(own, id)).pairs.at(-1).status === 'done')
  assert.deepEqual(
    (await getThread(own, id)).pairs.map((x) => x.q),
    ['测试', 'A', 'C']
  )
})
test('a rejected steer retains the message, edit draft survives restart without auto-send', async (t) => {
  let finish
  const { own, restart } = await fixture(
    t,
    async (_, engine, prompt, signal, options) =>
      new Promise((resolve) => {
        options.registerSteer(async () => {
          throw Error('未确认')
        })
        finish = resolve
      })
  )
  const { id } = await own('private', plain)
  await own('queue', { id, action: 'add', text: '保留' })
  const t0 = await getThread(own, id)
  const action = { id, item: t0.queue[0].id, text: '保留' }
  await assert.rejects(own('queue', { ...action, action: 'steer', previousAt: t0.pairs[0].at }), /409/)
  finish('完成')
  await until(async () => (await getThread(own, id)).pairs[0].status === 'done')
  assert.equal((await getThread(own, id)).paused, 'unconfirmed')
  await own('queue', { ...action, action: 'begin-edit' })
  const editId = (await getThread(own, id)).queue[0].edit.id
  await own('save-draft', { key: 'queue:' + editId, text: '未保存的修改' })
  await restart()
  const restored = await getThread(own, id)
  assert.equal(restored.queue[0].edit.text, '未保存的修改')
  assert.equal(restored.queue[0].text, '保留')
  await own('queue', { ...action, editId, action: 'cancel-edit' })
  assert.equal((await getThread(own, id)).paused, 'restart')
  assert.equal((await getThread(own, id)).pairs.length, 1)
})
test('granting an active project queue starts no duplicate task and drains in order', async (t) => {
  const project = tmp(t),
    calls = []
  const { own } = await fixture(
    t,
    async (_, engine, prompt, signal, opts) =>
      new Promise((resolve) => {
        calls.push({ q: prompt.split('用户：').at(-1), write: opts.write, done: () => resolve('ok') })
      }),
    { chooseDirectory: async () => project }
  )
  const { id: projectId } = await own('add-project')
  const { id } = await own('private', {
    engine: 'DSH',
    projectId,
    write: true,
    confirmWrite: projectId,
    question: '首条',
  })
  const enqueue = (text) => own('queue', { id, action: 'add', write: true, text })
  await enqueue('还有呢')
  await enqueue('继续')
  const top = (await getThread(own, id)).queue[0]
  const auth = {
    id,
    item: top.id,
    action: 'resume',
    text: top.text,
    write: true,
    rememberWrite: true,
    confirmWrite: projectId,
  }
  await assert.rejects(own('queue', { ...auth, confirmWrite: 'other' }), /403/)
  await assert.rejects(own('queue', { ...auth, text: '过期' }), /409/)
  await assert.rejects(own('queue', { ...auth, rememberWrite: false }), /403/)
  assert.deepEqual((await own('state')).editGrants, [])
  await own('queue', auth)
  assert.equal(calls.length, 1)
  assert.equal((await getThread(own, id)).queue.length, 2)
  calls[0].done()
  await until(() => calls.length === 2)
  calls[1].done()
  await until(() => calls.length === 3)
  calls[2].done()
  await until(async () => (await getThread(own, id)).pairs.at(-1).status === 'done')
  assert.deepEqual(
    calls.map((c) => c.q),
    ['首条', '还有呢', '继续']
  )
  assert.ok(calls.every((c) => c.write))
  const end = await getThread(own, id)
  assert.equal(end.queue.length, 0)
  assert.equal(end.paused, undefined)
})
test('immediate replies still drain every automatic follow-up exactly once', async (t) => {
  const calls = []
  let release
  const hold = new Promise((resolve) => {
    release = resolve
  })
  const { own } = await fixture(t, async (_, engine, input) => {
    calls.push(input.split('用户：').at(-1))
    if (calls.length === 1) await hold
    return 'ok'
  })
  const { id } = await own('private', { engine: 'DSH', question: 'first' })
  for (const text of ['second', 'third', 'fourth']) await own('queue', { id, action: 'add', text })
  release()
  await until(async () => !(await getThread(own, id)).queue.length, 1800)
  assert.deepEqual(calls, ['first', 'second', 'third', 'fourth'])
})

test('a failed turn pauses its queue until a successful retry, restart requires explicit resumption', async (t) => {
  const calls = []
  const { own, restart } = await fixture(
    t,
    async (_, engine, prompt) =>
      new Promise((resolve, reject) => {
        calls.push({ done: () => resolve('ok'), fail: () => reject(Error('模拟异常')) })
      })
  )
  const { id } = await own('private', plain)
  const enqueue = (text) => own('queue', { id, action: 'add', text })
  await enqueue('第二条')
  calls[0].fail()
  await until(async () => (await getThread(own, id)).paused === 'failed')
  const last = (await getThread(own, id)).pairs.at(-1)
  assert.equal(calls.length, 1)
  await own('private', { engine: 'Codex', id, retry: true, previousAt: last.at })
  calls[1].done()
  await until(() => calls.length === 3)
  await enqueue('第三条')
  calls[2].fail()
  await until(async () => (await getThread(own, id)).paused === 'failed')
  await restart((data) => {
    data.threads.find((t) => t.id === id).paused = true
  })
  const paused = await getThread(own, id)
  assert.equal(paused.paused, 'restart')
  assert.equal(calls.length, 3)
  await own('queue', { id, action: 'resume', item: paused.queue[0].id })
  calls[3].done()
  await until(async () => (await getThread(own, id)).pairs.at(-1).status === 'done')
  assert.equal((await getThread(own, id)).queue.length, 0)
})
test('DSH project tools prefer file operations and only pause PowerShell on sandbox startup failure', async (t) => {
  const project = tmp(t),
    calls = []
  const { own, pair } = await fixture(
    t,
    async (_, engine, prompt, signal, opts) => {
      assert.match(opts.dshSession?.instructions || prompt, /glob、grep/)
      calls.push(opts.disablePowerShell)
      if (calls.length === 1)
        opts.progress({
          tool: {
            id: 'cmd',
            label: '执行命令',
            status: 'error',
            detail: 'Get-ChildItem',
            restriction: 'sandbox',
          },
        })
      return 'ok'
    },
    { chooseDirectory: async () => project }
  )
  const { id: projectId } = await own('add-project')
  const msg = { engine: 'DSH', question: '查看文件', projectId }
  const { id } = await own('private', msg)
  if (process.platform !== 'win32') await own('update-thread', { id, dshPowerShell: false })
  await own('private', { ...msg, id })
  const other = await pair('mobile', '只读设备')
  await assert.rejects(other('update-thread', { id, dshPowerShell: true }), /403/)
  await own('update-thread', { id, dshPowerShell: true })
  await own('private', { ...msg, id })
  assert.deepEqual(calls, [false, true, false])
})

test('Codex resolves a project by full path across pages and never creates after an invalid list', async (t) => {
  const { codexProject } = require('../build/host/native-project.js')
  const parent = tmp(t)
  const dir = path.join(parent, 'A', '目录')
  const project = { dir, name: '目录' }
  const calls = []
  const picked = await codexProject(project, async (method, params) => {
    calls.push(method)
    if (!params.cursor)
      return {
        data: [{ id: 'wrong', roots: [{ path: path.join(parent, 'B', '目录') }] }],
        nextCursor: 'more',
      }
    return { data: [{ id: 'right', roots: [{ path: path.toNamespacedPath(dir) }] }] }
  })
  assert.equal(picked, 'right')
  assert.deepEqual(calls, ['project/list', 'project/list'])
  assert.equal(
    await codexProject(project, async (method) => {
      assert.equal(method, 'project/list')
    }),
    undefined
  )
  const keys = []
  for (let i = 0; i < 2; i++) {
    assert.equal(
      await codexProject(project, async (method, params) => {
        if (method === 'project/list') return { data: [] }
        assert.equal(method, 'project/create')
        keys.push(params.idempotencyKey)
        return { project: { id: 'new', roots: params.roots } }
      }),
      'new'
    )
  }
  assert.equal(keys[0], keys[1])
})
test('DSH uses host-bound sessions in projects and chat, skipping one-off turns', async (t) => {
  const dir = tmp(t),
    calls = []
  const stored = { id: 'session-one', scope: 'private', storage: 'local' }
  const { own, restart, pair } = await fixture(
    t,
    async (_, engine, input, signal, opts) => {
      const s = opts.dshSession
      calls.push({ input, enabled: !!s, id: s?.existing?.id })
      if (s && !s.existing) s.bind(stored)
      return '答'
    },
    { chooseDirectory: async () => dir }
  )
  const { id: projectId } = await own('add-project')
  const ask = { engine: 'DSH', question: '只发问题', dshSession: { id: 'spoof' }, sessionId: 'spoof' }
  const { id } = await own('private', { ...ask, projectId })
  assert.equal(calls[0].input, ask.question)
  assert.equal(calls[0].id, undefined)
  await restart()
  await own('private', { ...ask, id, question: '追问' })
  assert.equal(calls[1].input, '追问')
  assert.equal(calls[1].id, stored.id)
  await own('private', { ...ask, id, context: false })
  await own('private', ask)
  assert.equal(calls[2].enabled, false)
  assert.equal(calls[3].enabled, true)
  assert.equal(calls[3].id, undefined)
  assert.deepEqual((await getThread(own, id)).dshSession, stored)
  const mobile = await pair('mobile', '手机')
  assert.doesNotMatch(JSON.stringify(await mobile('state')), /session-one/)
  await assert.rejects(mobile('link-native', { id, sessionId: stored.id }), /403/)
  await assert.rejects(own('link-native', { id, sessionId: 'spoof' }), /409/)
})
test('link-native confirms the original Codex ID without replay, including after a failed attempt', async (t) => {
  const project = fs.realpathSync.native(tmp(t))
  const original = { id: 'local-session', scope: 'isolated', storage: 'local' }
  const inputs = []
  let attempts = 0
  const { own, restart } = await fixture(
    t,
    async (_, engine, input, signal, options) => {
      if (options.session?.linkOnly) {
        assert.equal(input, '')
        assert.equal(options.write, false)
        assert.equal(options.project.dir, project)
        assert.equal(options.session.existing.id, original.id)
        options.session.bind({
          ...original,
          id: ++attempts === 1 ? 'different-session' : original.id,
          storage: 'native',
          projectId: 'native-project',
        })
        return ''
      }
      inputs.push(input)
      options.session.bind(original)
      return 'done'
    },
    { chooseDirectory: async () => project }
  )
  const { id: projectId } = await own('add-project')
  const { id } = await own('private', { ...plain, projectId })
  await until(async () => (await getThread(own, id)).pairs[0].status === 'done')
  const before = await getThread(own, id)
  const link = () => own('link-native', { id, sessionId: original.id })
  await assert.rejects(link(), /409/)
  assert.deepEqual((await getThread(own, id)).codexSession, original)
  await link()
  await restart()
  const after = await getThread(own, id)
  assert.equal(after.codexSession.projectId, 'native-project')
  assert.equal(after.codexSession.id, original.id)
  assert.deepEqual(after.pairs, before.pairs)
  await assert.rejects(link(), /409/)
  assert.equal(attempts, 2)
  assert.deepEqual(inputs, [plain.question])
})

test('diagnostics, subscription refresh and removing a linked profile are local and keep its files', async (t) => {
  const home = tmp(t)
  const configFile = path.join(home, 'config.toml')
  fs.writeFileSync(configFile, 'model="demo"')
  const queries = []
  const makeCatalog = (_, accounts) => ({
    clear() {},
    async list(engine) {
      if (engine !== 'Codex') return []
      return [
        { id: 'default', label: 'Default', base: 'demo', models: [{ id: 'demo' }], native: false },
        ...accounts.map((a) => ({ id: a.id, label: a.name, base: '', native: true, models: [] })),
      ]
    },
    async refresh(id) {
      queries.push(id)
      return {
        id,
        base: 'shown',
        label: 'Linked',
        plan: 'Example',
        limits: [{ used: 25 }],
        models: [{ id: 'shown' }],
      }
    },
  })
  const { own, pair, restart } = await fixture(t, undefined, {
    installed: { Codex: { exe: process.execPath }, DSH: null, OpenCode: null },
    chooseDirectory: async () => home,
    makeCatalog,
  })
  const { id } = await own('add-account', { name: 'Linked' })
  assert.equal((await own('add-account', { name: 'Duplicate' })).id, id)
  const other = await pair('mobile', 'phone')
  for (const route of ['diagnose', 'remove-account', 'subscription']) {
    await assert.rejects(other(route, { id, configId: id }), /403/)
  }
  const info = await own('diagnose')
  const codex = info.find((item) => item.name === 'Codex')
  assert.equal(codex.version, process.versions.node)
  assert.equal(codex.profiles, 2)
  assert.equal(codex.models, 1)
  assert.ok(info.filter((item) => item.name !== 'Codex').every((item) => item.version === '未安装'))
  assert.deepEqual(queries, [])
  await assert.rejects(own('subscription', { configId: 'default' }), /422/)
  const refreshed = await own('subscription', { configId: id })
  assert.equal(refreshed.plan, 'Example')
  assert.equal(refreshed.limits[0].used, 25)
  await own('remove-account', { id })
  await restart()
  assert.deepEqual((await own('state')).accounts, [])
  await assert.rejects(own('subscription', { configId: id }), /422/)
  assert.deepEqual(queries, [id])
  assert.equal(fs.readFileSync(configFile, 'utf8'), 'model="demo"')
})

test('linking a Codex record keeps the original, rejects a different project and never overwrites native history', (t) => {
  const { copyRollout } = require('../build/host/native-project.js')
  const store = tmp(t),
    home = tmp(t),
    scope = 'a'.repeat(64),
    id = crypto.randomUUID(),
    project = { dir: tmp(t) }
  const local = path.join(store, 'codex-sessions', scope)
  const name = path.join('sessions', '2026', '12', '30', 'rollout-sample-' + id + '.jsonl')
  const src = path.join(local, name)
  fs.mkdirSync(path.dirname(src), { recursive: true })
  const record = JSON.stringify({ type: 'session_meta', payload: { id, cwd: project.dir } }) + '\n'
  fs.writeFileSync(src, record)
  assert.throws(() => copyRollout(store, home, scope, id, { dir: home }))
  const copy = () => copyRollout(store, home, scope, id, project)
  copy()
  copy()
  assert.equal(fs.readFileSync(src, 'utf8'), record)
  const dest = path.join(home, name)
  fs.writeFileSync(dest, 'existing')
  assert.throws(copy)
  assert.equal(fs.readFileSync(dest, 'utf8'), 'existing')
})

test('task feed stays thin and isolated, carries live deltas and reboots safely', async (t) => {
  let step, done
  const { own, pair, restart } = await fixture(
    t,
    (_s, _e, _i, _a, o) =>
      new Promise((resolve) => {
        step = o.progress
        done = resolve
      })
  )
  const phone = await pair('mobile', 'Tablet')
  const a = await own('watch')
  const { id } = await own('private', plain)
  const b = await own('watch', { seq: a.seq, epoch: a.epoch })
  assert.ok(b.base.running.includes(id))
  const changed = own('watch', { seq: b.seq, epoch: b.epoch, wait: true })
  await delay(30)
  step({ partial: 'live', steps: [{ step: 'smoke', status: 'inProgress' }] })
  const c = await changed
  assert.equal(c.base, undefined)
  assert.equal(c.activity[id].partial, 'live')
  assert.equal(c.tails[0].turn.steps[0].step, 'smoke')
  done('historic-large-body'.repeat(1000))
  await until(async () => !(await own('state')).running.length)
  const fresh = await own('watch')
  assert.equal(JSON.stringify(fresh).includes('historic-large-body'), false)
  assert.ok((await own('turns', { ids: [id] })).threads[0].pairs[0].a.length > 10000)
  const turn = (await getThread(own, id)).pairs.at(-1)
  await own('acknowledge', { id, at: turn.at })
  assert.equal((await getThread(own, id)).seenAt, turn.at)
  for (const api of ['watch', 'turns', 'acknowledge', 'capabilities', 'preset', 'sync'])
    await assert.rejects(phone(api, { id }), /403/)
  await restart()
  const loaded = await own('watch', { epoch: fresh.epoch, seq: fresh.seq })
  assert.notEqual(loaded.epoch, fresh.epoch)
  assert.ok(loaded.base)
})

test('native questions are one-use, distinct from tool grants and scoped on mobile', async (t) => {
  const { own, pair } = await fixture(t, async (_, name, text, signal, opt) => {
    opt.progress({ steps: [{ step: '验证', status: 'inProgress' }] })
    const picks = await opt.askUser(
      [
        {
          id: 'storage',
          header: '存储',
          question: '保存到哪里',
          options: [{ label: '本地', description: '不上传' }],
        },
      ],
      signal
    )
    return picks.join() || 'skip'
  })
  const phone = await pair('mobile', '手机')
  const { id } = await own('private', plain)
  const q = (await own('state')).activity[id].input
  const at = (await getThread(own, id)).pairs[0].at
  const answer = { id, requestId: q.requestId, answers: ['本地'], at }
  await own('remote-rights', { id: (await own('state')).devices[0].id, ids: [id], approve: true })
  assert.equal((await phone('state')).remote.tasks[0].input, undefined)
  await assert.rejects(phone('answer', answer), /403/)
  await own('remote-rights', { id: (await own('state')).devices[0].id, ids: [id], answer: true })
  assert.equal((await phone('state')).remote.tasks[0].input.questions[0].question, '保存到哪里')
  await assert.rejects(phone('answer', { ...answer, at: 0 }), /409/)
  await assert.rejects(phone('answer', { ...answer, answers: ['不允许'] }), /422/)
  await phone('answer', answer)
  await assert.rejects(own('answer', answer), /409/)
  assert.equal((await getThread(own, id)).pairs[0].a, '本地')
})

test('project waiting list drains in order, honors revocation and never replays on startup', async (t) => {
  const folder = tmp(t),
    calls = [],
    finish = []
  const { own, restart } = await fixture(
    t,
    (_, engine, text, signal, options) =>
      new Promise((resolve) => {
        calls.push([text, options.write])
        finish.push(resolve)
      }),
    { chooseDirectory: async () => folder }
  )
  const { id: projectId } = await own('add-project')
  const write = { ...plain, projectId, write: true, confirmWrite: projectId }
  await own('private', write)
  await assert.rejects(own('private', write), /409/)
  const { id } = await own('private', { ...write, defer: true, question: 'second' })
  const third = await own('private', { ...write, defer: true, question: 'third' })
  assert.equal(calls.length, 1)
  await own('revoke-edit', { id: third.id })
  finish.shift()('first result')
  await until(() => finish.length)
  assert.deepEqual(calls[1], ['second', true])
  finish.shift()('second result')
  await until(async () => (await getThread(own, third.id)).paused === 'permission')
  assert.equal((await getThread(own, id)).pairs.length, 1)
  await restart()
  const blocked = await getThread(own, third.id)
  assert.equal(blocked.paused, 'restart')
  assert.equal(calls.length, 2)
  await own('queue', { id: third.id, item: blocked.queue[0].id, action: 'resume', write: false })
  assert.deepEqual(calls[2], ['third', false])
  finish.shift()('ok')
  await until(async () => !(await own('state')).running.length)
})

test('project presets bind engine and model, discover tools without exposing credentials, keep reviewers read only', async (t) => {
  const folder = tmp(t),
    calls = []
  const skill = path.join(folder, '.agents', 'skills', 'local-test')
  fs.mkdirSync(skill, { recursive: true })
  fs.writeFileSync(path.join(skill, 'SKILL.md'), 'private-skill-body')
  fs.writeFileSync(
    path.join(folder, 'opencode.json'),
    JSON.stringify({ mcp: { fixture: { url: 'private-server-url', token: 'do-not-show' } } })
  )
  const { own } = await fixture(
    t,
    async (_, name, text, _signal, opts) => {
      calls.push(opts)
      return 'ok'
    },
    {
      chooseDirectory: async () => folder,
      installed: { OpenCode: { exe: 'opencode' }, Codex: { exe: 'codex' } },
      makeCatalog: () => ({
        select: async (engine, id = 'default', model = '') => ({ id, model, label: engine }),
      }),
    }
  )
  const { id: projectId } = await own('add-project')
  const selection = { engine: 'OpenCode', projectId, configId: 'default', model: 'model1' }
  const caps = await own('capabilities', selection)
  assert.ok(caps.skills.find((s) => s.name === 'local-test'))
  assert.ok(caps.servers.find((s) => s.name === 'fixture'))
  assert.doesNotMatch(JSON.stringify(caps), /do-not-show|private-server-url|private-skill-body/)
  const preset = { ...selection, hidden: [], disabled: ['fixture'], locked: true }
  await own('preset', preset)
  await assert.rejects(own('private', { ...selection, engine: 'Codex', question: 'blocked' }), /403/)
  await assert.rejects(own('private', { ...selection, model: 'model2', question: 'blocked' }), /403/)
  const { id } = await own('private', { ...selection, question: 'hello' })
  assert.deepEqual(calls[0].config.disabled, ['fixture'])
  const at = (await getThread(own, id)).pairs[0].at
  await own('preset', { ...preset, remove: true })
  const review = await own('handoff', {
    ...selection,
    id,
    engine: 'Codex',
    reviewAt: at,
    confirm: true,
    text: '审阅',
  })
  assert.equal(calls.length, 1)
  const next = { ...selection, engine: 'Codex', id: review.id, question: '$local-test check' }
  await assert.rejects(own('private', { ...next, write: true, confirmWrite: projectId }), /403/)
  await own('private', next)
  assert.equal(calls[1].config.skills[0].name, 'local-test')
})

test('worktree creation, safe fast-forward, guarded cleanup and session diff', async (t) => {
  const root = tmp(t),
    folder = path.join(root, 'demo')
  fs.mkdirSync(folder)
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, windowsHide: true, stdio: 'pipe' })
  git(folder, 'init', '-b', 'main')
  git(folder, 'config', 'user.email', 'test@example.invalid')
  git(folder, 'config', 'user.name', 'test')
  git(folder, 'config', 'commit.gpgsign', 'false')
  fs.writeFileSync(path.join(folder, 'file.txt'), 'original\n')
  git(folder, 'add', 'file.txt')
  git(folder, 'commit', '-m', 'start')
  const { own } = await fixture(
    t,
    async (_, name, input, signal, o) => {
      fs.writeFileSync(path.join(o.project.dir, 'file.txt'), input.match(/revision\d+$/)[0] + '\n')
      return 'done'
    },
    { chooseDirectory: async () => folder }
  )
  const { id: source } = await own('add-project')
  const { id: tree } = await own('git', { projectId: source, action: 'worktree', confirm: source })
  const dir = (await own('state')).projects.find((p) => p.id === tree).dir
  const write = { ...plain, projectId: tree, confirmWrite: tree, write: true }
  const { id } = await own('private', { ...write, question: 'revision1' })
  await until(async () => !(await own('state')).running.length)
  await own('private', { ...write, id, question: 'revision2' })
  await until(async () => !(await own('state')).running.length)
  const changes = await own('review', { id, index: 1, scope: 'session' })
  assert.deepEqual(
    changes.files[0].lines.slice(-2).map((line) => line.trimEnd()),
    ['-original', '+revision2']
  )
  const command = (action) => own('git', { action, projectId: tree, confirm: tree })
  await assert.rejects(command('clean-tree'), /422/)
  git(dir, 'add', 'file.txt')
  git(dir, 'commit', '-m', 'result')
  await assert.rejects(command('clean-tree'), /未合并/)
  await command('merge-tree')
  assert.equal(fs.readFileSync(path.join(folder, 'file.txt'), 'utf8').trim(), 'revision2')
  const result = await command('clean-tree')
  assert.equal(result.id, source)
  assert.equal(fs.existsSync(dir), false)
  assert.equal((await getThread(own, id)).archived, true)
})

test('Codex app-server plan, interactive answer and bounded native fork use real protocol messages', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bb-protocol-'))
  t.after(() => fs.promises.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 75 }))
  const { projectTurn } = require('../build/host/project-codex.js')
  fs.writeFileSync(
    path.join(root, 'app-server'),
    [
      'const send=m=>console.log(JSON.stringify(m))',
      "require('node:readline').createInterface({input:process.stdin}).on('line',line=>{",
      'const m=JSON.parse(line),p=m.params,id=m.id',
      'if(id===1)send({id,result:{}})',
      "if(m.method==='thread/start')send({id,result:{thread:{id:'new'},model:'test'}})",
      "if(m.method==='turn/start'&&p.collaborationMode?.mode==='plan'){",
      "send({id,result:{turn:{id:'T1'}}})",
      "send({method:'turn/plan/updated',params:{threadId:'new',turnId:'T1',plan:[{step:'verify',status:'inProgress'}]}})",
      "send({id:91,method:'item/tool/requestUserInput',params:{threadId:'new',turnId:'T1',questions:[{id:'a',question:'choose',options:[{label:'A'}]}]}})}",
      "if(id===91){send({method:'item/completed',params:{threadId:'new',item:{type:'plan',text:m.result.answers.a.answers[0]}}});send({method:'turn/completed',params:{threadId:'new',turn:{status:'completed'}}})}",
      "if(m.method==='thread/fork'&&p.threadId==='new'&&p.lastTurnId==='T1'){send({id,result:{thread:{id:'fork',turns:[{id:'T1'}]}}})}",
      '})',
    ].join('\n')
  )
  let binding
  const events = []
  const opts = {
    project: { dir: root },
    chatOnly: true,
    write: false,
    env: process.env,
    config: { home: root },
    effort: 'default',
    progress: (x) => events.push(x),
    session: {
      store: root,
      plan: true,
      title: 'plan',
      bind: (v) => {
        binding = v
      },
    },
    askUser: async (questions) => [questions[0].options[0].label],
  }
  const turn = () => projectTurn({ exe: process.execPath }, 'hello', AbortSignal.timeout(4500), opts)
  assert.equal(await turn(), 'A')
  assert.ok(events.some((e) => e.steps?.[0].step === 'verify'))
  assert.ok(events.some((e) => e.nativeTurn === 'T1'))
  assert.equal(binding.id, 'new')
  opts.session.existing = binding
  opts.session.fork = { lastTurnId: 'T1' }
  await turn()
  assert.equal(binding.id, 'fork')
})

test('Only visible desktop threads can hold native Codex writers and do not create turns or jobs', async (t) => {
  const attached = [],
    released = [],
    sends = []
  const done = Promise.withResolvers()
  const close = Promise.withResolvers()
  const { own, pair, restart } = await fixture(
    t,
    async (_, engine, prompt, signal, options) => {
      const s = options.session
      if (s.viewOnly) {
        assert.equal(prompt, '')
        assert.equal(options.write, false)
        const id = s.existing.id
        attached.push(id)
        const exit = Promise.withResolvers()
        assert.equal(
          s.retain({
            closed: exit.promise,
            release() {
              released.push(id)
              if (id === 'first') close.promise.then(exit.resolve)
              else exit.resolve()
            },
          }),
          true
        )
        return ''
      }
      sends.push(prompt)
      if (!s.existing) s.bind({ id: prompt, scope: 'fixture', storage: 'native' })
      if (prompt === 'continue') await done.promise
      return 'ok'
    },
    { desktopDir: tmp(t) }
  )
  const create = async (question) => {
    const { id } = await own('private', { ...plain, question })
    await until(async () => !(await own('state')).running.length)
    return id
  }
  const a = await create('first'),
    b = await create('second')
  const panes = (...ids) => own('codex-views', { ids })
  const mobile = await pair('mobile', 'phone')
  await assert.rejects(mobile('codex-views', { ids: [a] }), /403/)
  await assert.rejects(panes(a, b, a), /422/)
  assert.equal((await mobile('state')).codexViews, undefined)
  await panes('first', 'second')
  assert.deepEqual(attached, [])
  await panes(a, b)
  const ready = async () => (await own('state')).codexViews
  await until(async () => (await ready())[b] === 'held')
  await panes(b, a)
  assert.deepEqual(await ready(), { [a]: 'held', [b]: 'held' })
  assert.deepEqual(attached, ['first', 'second'])
  assert.deepEqual((await own('state')).running, [])
  assert.equal((await getThread(own, a)).pairs.length, 1)
  await panes(a)
  assert.deepEqual(released, ['second'])
  await own('private', { ...plain, id: a, question: 'continue' })
  assert.deepEqual(released, ['second', 'first'])
  assert.deepEqual(sends, ['first', 'second'])
  close.resolve()
  await until(() => sends.length === 3)
  await panes()
  assert.deepEqual((await own('state')).running, [a])
  done.resolve()
  await until(async () => !(await own('state')).running.length)
  await panes(b)
  await until(async () => (await ready())[b] === 'held')
  await restart()
  assert.deepEqual(released, ['second', 'first', 'second'])
  assert.deepEqual(await ready(), {})
  assert.equal((await getThread(own, a)).pairs.length, 2)
  assert.deepEqual(sends, ['first', 'second', 'continue'])
})

test('Codex drops a late idle connection after switching away, even if the pane reopens immediately', async () => {
  const { codexViews } = require('../build/host/codex-views.js')
  const pending = [],
    released = []
  const views = codexViews(
    async (id, signal, retain) => {
      const gate = Promise.withResolvers()
      pending.push({ signal, retain, gate })
      await gate.promise
    },
    () => false,
    () => {}
  )
  const writer = { closed: new Promise(() => {}), release: () => released.push(true) }
  views.select(['a'])
  views.select([])
  views.select(['a'])
  assert.equal(pending[0].signal.aborted, true)
  assert.equal(pending[0].retain(writer), false)
  pending[0].gate.resolve()
  await until(() => pending.length === 2)
  assert.equal(pending[1].retain(writer), true)
  pending[1].gate.resolve()
  views.select([])
  assert.equal(released.length, 1)
  assert.deepEqual(views.status(), {})
})

test('Codex writer conflicts retry only resume, never replay a turn, and stop promptly', async (t) => {
  const { projectTurn } = require('../build/host/project-codex.js')
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bb-codex-writer-'))
  t.after(() => fs.promises.rm(root, { recursive: true, force: true, maxRetries: 12, retryDelay: 100 }))
  fs.writeFileSync(
    path.join(root, 'app-server'),
    [
      'const send = m => console.log(JSON.stringify(m))',
      'let count=0',
      "require('node:readline').createInterface({input:process.stdin}).on('line',line=>{",
      'const {method,id,params}=JSON.parse(line), mode=process.env.FIXTURE_SCENARIO',
      "if(method==='initialize')return send({id,result:{}})",
      "if(method==='thread/resume'||method==='turn/start'||method==='thread/fork')require('fs').appendFileSync(mode,method+'\\n')",
      "const error={code:-32600,message:'thread held already has an active writer'}",
      "if(method==='thread/resume'){",
      " if(mode==='auth')return send({id,error:{code:-32600,message:'unauthorized'}})",
      " if(mode==='other')return send({id,error:{...error,message:'thread different already has an active writer'}})",
      " if(mode==='stop'||(mode==='short'&&!count++))return send({id,error})",
      " return send({id,result:{thread:{id:'held',ephemeral:false}}})}",
      "if(method==='turn/start'){",
      " if(mode==='after')return send({id,error})",
      " send({id,result:{turn:{id:'new'}}})",
      " send({method:'item/completed',params:{threadId:'held',item:{type:'agentMessage',text:'OK'}}})",
      " send({method:'turn/completed',params:{threadId:'held',turn:{status:'completed'}}})}",
      "if(method==='thread/read'){",
      " const turn={id:'T',status:'completed',items:[{type:'userMessage',content:[{text:'q'}]},{type:'agentMessage',text:'a'}]}",
      " send({id,result:{thread:{id:'held',turns:[turn,turn]}}})}",
      '})',
    ].join('\n')
  )
  const attempt = (name, viewOnly = false) => {
    const ctrl = new AbortController()
    return projectTurn(
      { exe: process.execPath },
      'hello',
      AbortSignal.any([ctrl.signal, AbortSignal.timeout(3500)]),
      {
        project: { dir: root },
        chatOnly: true,
        write: false,
        env: { ...process.env, FIXTURE_SCENARIO: name },
        config: { home: root },
        effort: 'default',
        progress: (update) => {
          if (name === 'stop' && update.phase === 'waitingWriter') setTimeout(() => ctrl.abort(), 25)
        },
        session: {
          store: root,
          title: 'test',
          existing: { id: 'held', storage: 'native' },
          viewOnly,
          bind() {
            throw Error('unexpected rebind')
          },
          ...(name === 'ambiguous' ? { fork: { anchor: { q: 'q', a: 'a' } } } : {}),
        },
      }
    )
  }
  const methods = (name) => fs.readFileSync(path.join(root, name), 'utf8').trim().split('\n')
  assert.equal(await attempt('view', true), '')
  assert.deepEqual(methods('view'), ['thread/resume'])
  assert.equal(await attempt('short'), 'OK')
  assert.deepEqual(methods('short'), ['thread/resume', 'thread/resume', 'turn/start'])
  await assert.rejects(attempt('auth'), /登录已失效/)
  await assert.rejects(attempt('other'), /未能打开/)
  await assert.rejects(attempt('stop'), /已停止/)
  await assert.rejects(attempt('after'), /请求失败/)
  await assert.rejects(attempt('ambiguous'), /无法核对/)
  await delay(310)
  for (const name of ['auth', 'other', 'stop']) assert.deepEqual(methods(name), ['thread/resume'])
  assert.deepEqual(methods('after'), ['thread/resume', 'turn/start'])
  assert.equal(fs.existsSync(path.join(root, 'ambiguous')), false)
})

test('a blocked Codex question can become a native branch draft without transferring grants, files outside the question or queued work', async (t) => {
  const folder = tmp(t)
  let release,
    calls = 0
  const { own, pair, restart } = await fixture(
    t,
    async (_, engine, input, signal, o) => {
      if (o.session.fork) {
        assert.equal(o.session.existing.id, 'original')
        assert.equal(o.session.fork.lastTurnId, 't1')
        assert.equal(o.write, false)
        o.session.bind({ id: 'branch', storage: 'native', scope: 'config' })
        return ''
      }
      if (++calls === 1) {
        o.session.bind({ id: 'original', storage: 'native', scope: 'config' })
        o.progress({ nativeTurn: 't1' })
        return 'ok'
      }
      o.progress({ phase: 'waitingWriter' })
      await new Promise((resolve) => {
        release = resolve
      })
      throw Object.assign(Error('busy'), { code: 'CODEX_WRITER_BUSY' })
    },
    { chooseDirectory: async () => folder }
  )
  const { id: projectId } = await own('add-project')
  const { id } = await own('private', {
    ...plain,
    projectId,
    write: true,
    confirmWrite: projectId,
    rememberWrite: true,
  })
  await until(async () => (await getThread(own, id)).pairs[0].status === 'done')
  const key = 'thread:' + id
  await own('draft-files', { key, add: [sampleText, sampleImage] })
  const fileIds = (await own('state')).draftFiles[key].map((f) => f.id)
  await own('private', { ...plain, id, question: 'followup', fileIds, write: true })
  await until(() => !!release)
  fs.writeFileSync(path.join(folder, 'other-writer.txt'), 'external')
  await own('queue', { id, action: 'add', text: 'queued', write: true })
  await own('save-draft', { key, text: 'separate draft' })
  release()
  await until(async () => (await getThread(own, id)).pairs[1].status === 'error')
  const original = await getThread(own, id)
  assert.equal(original.pairs[1].resumeBlocked, true)
  assert.equal(original.pairs[1].review, undefined)
  const payload = { id, index: 0, native: true, recoverAt: original.pairs[1].at }
  await assert.rejects(own('fork', { ...payload, recoverAt: 0 }), /409/)
  await assert.rejects(own('fork', { ...payload, native: false }), /409/)
  const mobile = await pair('mobile', 'viewer')
  await assert.rejects(mobile('fork', payload), /403/)
  const { id: fork } = await own('fork', payload)
  const s = await own('state')
  assert.equal((await getThread(own, id)).codexSession.id, 'original')
  assert.equal((await getThread(own, id)).queue.length, 1)
  assert.equal((await getThread(own, fork)).codexSession.id, 'branch')
  assert.equal((await getThread(own, fork)).pairs.length, 1)
  assert.equal((await getThread(own, fork)).queue, undefined)
  assert.deepEqual(s.editGrants, [id])
  assert.equal(s.drafts[key], 'separate draft')
  assert.equal(s.drafts['thread:' + fork], 'followup')
  assert.deepEqual(
    s.draftFiles['thread:' + fork].map((f) => f.id),
    fileIds
  )
  await restart()
  assert.equal((await own('state')).drafts['thread:' + fork], 'followup')
  assert.equal(calls, 2)
})

test('sync appends only new completed local turns without starting a model or replacing newer drafts', async (t) => {
  const home = tmp(t),
    folder = fs.realpathSync.native(tmp(t)),
    log = path.join(home, 'sessions', 'a.jsonl')
  fs.mkdirSync(path.dirname(log))
  let calls = 0
  const { own } = await fixture(
    t,
    async (_, engine, input, sig, o) => {
      calls++
      o.session.bind({ id: 'native', scope: 'scope', storage: 'native' })
      return 'answer'
    },
    {
      chooseDirectory: async () => folder,
      makeCatalog: () => ({
        select: async () => ({ id: 'default', model: 'model', label: 'fixture', home }),
      }),
    }
  )
  const projectId = (await own('add-project')).id
  const { id } = await own('private', { projectId, engine: 'Codex', question: 'first' })
  const user = (role, text) => ({
    type: 'response_item',
    payload: {
      type: 'message',
      role,
      content: [{ type: role === 'user' ? 'input_text' : 'output_text', text }],
    },
  })
  fs.writeFileSync(
    log,
    [
      { type: 'session_meta', payload: { id: 'native', cwd: folder } },
      user('user', 'first'),
      user('assistant', 'answer'),
      user('user', 'other'),
      user('assistant', 'external'),
      user('user', 'pending'),
    ]
      .map((v) => JSON.stringify(v))
      .join('\n')
  )
  await own('save-draft', { key: 'thread:' + id, text: 'private draft' })
  assert.equal((await own('sync', { id })).added, 1)
  assert.equal((await own('sync', { id })).added, 0)
  assert.equal((await getThread(own, id)).pairs.length, 2)
  assert.equal((await own('state')).drafts['thread:' + id], 'private draft')
  assert.equal(calls, 1)
})

test('relinking the same Codex directory restores the old profile and session ID without replay or edit rights', async (t) => {
  const first = tmp(t)
  const second = tmp(t)
  const workspace = fs.realpathSync.native(tmp(t))
  let target = first
  for (const dir of [first, second]) {
    fs.writeFileSync(path.join(dir, 'config.toml'), 'model = "one"')
    fs.writeFileSync(path.join(dir, 'work.config.toml'), 'model = "two"')
  }
  const inputs = []
  const { own, restart, pair } = await fixture(
    t,
    async (_, engine, input, signal, options) => {
      inputs.push([input, options.session.existing?.id, options.write])
      if (!options.session.existing) options.session.bind({ id: 'kept', scope: 's', storage: 'local' })
      return 'reply'
    },
    { chooseDirectory: async (kind) => (kind === 'account' ? target : workspace) }
  )
  const { id: projectId } = await own('add-project')
  const { id: account } = await own('add-account', { name: 'Work' })
  const configId = account + ':profile:work'
  const { id } = await own('private', { ...plain, projectId, configId })
  await until(async () => (await getThread(own, id)).pairs[0].status === 'done')
  await own('grant-session-edit', { id, confirmWrite: projectId, engine: 'Codex', configId })
  assert.ok((await own('state')).editGrants.includes(id))
  const phone = await pair('mobile', 'fixture phone')
  const device = (await own('state')).devices.find((d) => d.name === 'fixture phone').id
  await own('remote-rights', { id: device, ids: [id], reply: true })
  await assert.rejects(own('remove-account', { id: account }), /409/)
  await own('remove-account', { id: account, confirm: true })
  assert.equal((await phone('state')).remote.tasks.length, 0)
  await assert.rejects(
    own('grant-session-edit', { id, confirmWrite: projectId, engine: 'Codex', configId }),
    /409/
  )
  const detached = await own('state')
  assert.equal(detached.accounts.length, 0)
  assert.equal(JSON.stringify(detached).includes(first), false)
  await assert.rejects(own('private', { ...plain, id, configId }), /422/)
  await restart()
  target = second
  const elsewhere = await own('add-account', { name: 'Work' })
  assert.notEqual(elsewhere.id, account)
  await assert.rejects(own('private', { ...plain, id, configId }), /422/)
  target = first
  const relinked = await own('add-account', { name: 'Original' })
  assert.equal(relinked.id, account, 'an explicit relink must preserve the thread configuration')
  assert.ok(!detached.editGrants.includes(id))
  assert.equal(inputs.length, 1)
  assert.equal((await getThread(own, id)).pairs.length, 1)
  await own('private', { id, engine: 'Codex', configId, question: 'next' })
  await until(async () => (await getThread(own, id)).pairs.at(-1).status === 'done')
  assert.deepEqual(
    inputs.map((x) => x[0]),
    [plain.question, 'next']
  )
  assert.equal(inputs[1][1], 'kept')
  assert.ok(!inputs[1][2])
})

test('an active account stays linked, and relinking never restarts a failed queue', async (t) => {
  const home = tmp(t)
  fs.writeFileSync(path.join(home, 'config.toml'), 'model="fixture"')
  const deferred = Promise.withResolvers()
  let calls = 0
  const { own } = await fixture(
    t,
    async () => {
      calls++
      return deferred.promise
    },
    { chooseDirectory: async () => home }
  )
  const { id: account } = await own('add-account', { name: 'Work' })
  const { id } = await own('private', { ...plain, configId: account })
  await own('queue', { id, action: 'add', text: 'pending' })
  const unlink = () => own('remove-account', { id: account, confirm: true })
  await assert.rejects(unlink(), /409/)
  assert.equal((await own('state')).accounts.length, 1)
  deferred.reject(Error('simulate an interrupted task'))
  await until(async () => (await getThread(own, id)).paused === 'failed')
  await unlink()
  assert.equal((await own('add-account', { name: 'Relinked' })).id, account)
  const saved = await getThread(own, id)
  assert.equal(saved.paused, 'failed')
  assert.deepEqual(
    saved.queue.map((m) => m.text),
    ['pending']
  )
  assert.equal(calls, 1)
})

test('resume imports use real projects and a verified native ID, never replay text, inherit writes or duplicate the original', async (t) => {
  const root = tmp(t)
  const home = path.join(root, 'fixture-home')
  const nested = path.join(home, 'sessions', '2027')
  fs.mkdirSync(nested, { recursive: true })
  fs.writeFileSync(path.join(home, 'config.toml'), 'model="test"\n')
  const cwd = fs.realpathSync.native(root)
  const id = crypto.randomUUID()
  const file = path.join(nested, 'rollout-fixture-' + id + '_' + crypto.randomUUID() + '.jsonl')
  const line = (role, content) => JSON.stringify({type:'response_item',payload:{type:'message',role,content}}) + '\n'
  const meta = {type:'session_meta',payload:{id, cwd, account_scoped:true, creator_account_id:'test'}}
  const original = JSON.stringify(meta) + '\n' + line('user','first') + line('assistant','old answer')
  const login = path.join(home, 'auth.json')
  fs.writeFileSync(login, JSON.stringify({tokens:{account_id:'another'}}))
  fs.writeFileSync(file, original)
  fs.writeFileSync(path.join(home,'session_index.jsonl'), JSON.stringify({id,thread_name:'会话新标题'})+'\n')
  let picked=home, confirmed=false, clicks=0, sends=0
  const {own,restart,pair} = await fixture(t, async (_spec, _engine, input, _signal, opts) => {
    sends++
    assert.equal(input,'fresh question')
    assert.equal(opts.project.dir,cwd)
    assert.equal(opts.session.existing.id,id)
    assert.equal(opts.write,false)
    return 'result'
  }, {chooseDirectory: async()=>picked, confirmHistoryFolder:async folder=>{
    assert.equal(folder,cwd)
    clicks++
    return confirmed
  }})
  const account = await own('add-account',{name:'import demo'})
  const selection = {engine:'Codex',configId:account.id}
  assert.equal((await own('history',selection)).rows.length,0)
  fs.writeFileSync(login, JSON.stringify({tokens:{account_id:'test'}}))
  const {rows} = await own('history',selection)
  assert.equal(rows.length,1)
  assert.equal(rows[0].title,'会话新标题')
  assert.equal(rows[0].resumable,true)
  assert.equal(JSON.stringify(rows).includes(id),false)
  const link = {...selection,key:rows[0].key,mode:'resume',dir:home,nativeId:'untrusted'}
  await assert.rejects(own('history',{...link,key:'../bad'}),/422/)
  assert.equal((await own('history',link)).cancelled,true)
  assert.equal((await own('state')).projects.length,0)
  confirmed = true
  const {id:tid} = await own('history',link)
  assert.equal(clicks,2)
  assert.equal((await own('history',link)).id,tid)
  const current = await getThread(own,tid)
  assert.equal(current.codexSession.id,id)
  assert.equal(current.configId,account.id)
  assert.equal(current.privateLocal,true)
  assert.equal(current.nativeImport,true)
  assert.equal(current.pairs[0].q,'first')
  assert.equal(current.pairs[0].a,'old answer')
  assert.equal(fs.readFileSync(file,'utf8'), original)
  const {id:copy} = await own('history',{...link,mode:'copy',projectId:current.projectId})
  assert.notEqual(tid,copy)
  assert.equal((await getThread(own,copy)).codexSession,undefined)
  const phone = await pair('mobile','demo')
  await assert.rejects(phone('history',link),/403/)
  assert.equal((await phone('state')).threads.length,0)
  await restart()
  const question = {...selection,id:tid,projectId:current.projectId,question:'fresh question'}
  await assert.rejects(own('private',{...question,write:true}),/403/)
  fs.writeFileSync(file,JSON.stringify({...meta,payload:{...meta.payload,cwd:home}})+'\n'+line('user','different project'))
  await assert.rejects(own('private',question),/409/)
  assert.equal(sends,0)
  fs.writeFileSync(file,original+line('user','external')+line('assistant','added'))
  assert.equal((await own('sync',{id:tid})).added,1)
  assert.equal((await own('sync',{id:tid})).added,0)
  await own('private',question)
  await until(async()=> (await getThread(own,tid)).pairs.at(-1).status==='done')
  assert.equal(sends,1)
  await own('remove-account',{id:account.id,confirm:true})
  await assert.rejects(own('history',link),/409/)
  await assert.rejects(own('sync',{id:tid}),/409/)
})

test('history scans the tail of oversized Codex records, skips partial writes and never treats arbitrary files as native IDs', async (t) => {
  const {scanHistory}=require('../build/host/history')
  const base=tmp(t), dir=path.join(base,'sessions')
  fs.mkdirSync(dir)
  const id=crypto.randomUUID(), file=path.join(dir,'rollout-example-'+id+'.jsonl')
  const header = (id) => JSON.stringify({type:'session_meta',payload:{id,cwd:base}})+'\n'
  const line = (role, content) => JSON.stringify({type:'response_item',payload:{type:'message',role,content}})+'\n'
  const fd=fs.openSync(file,'wx')
  try {
    fs.writeSync(fd,header(id)+line('user','old')+line('assistant','before'))
    fs.writeSync(fd,Buffer.from('\n'+line('user','newest')+line('assistant','after')+'{"unfinished":'),0,undefined,36*1024*1024)
  } finally {fs.closeSync(fd)}
  fs.writeFileSync(path.join(dir,'arbitrary.jsonl'),header(crypto.randomUUID())+line('user','unverified'))
  const {rows}=await scanHistory('Codex',base,undefined,base)
  assert.equal(rows.length,2)
  assert.equal(rows.find(r=>r.title==='unverified').resumable,false)
  const r=rows.find(x=>x.resumable)
  assert.equal(r.truncated,true)
  const selected=await scanHistory('Codex',base,r.key,base)
  assert.equal(selected.nativeId,id)
  assert.equal(selected.pairs.at(-1).q,'newest')
  assert.equal(selected.pairs.at(-1).a,'after')
})
