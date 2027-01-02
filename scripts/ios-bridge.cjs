// Cross-platform smoke test. Only a randomly created, isolated desktop is used.
const { start } = require('../build/host/server')
const { newPhoneKey } = require('../build/shared/phone')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { spawn, execFile, execFileSync } = require('node:child_process')
const run = require('node:util').promisify(execFile)
const http = require('node:http')
const simulator = process.argv[2] === '--simulator'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
async function verify() {
  const { startRelay } = await import('../relay/server.mjs')
  const { cloudMock, origin: service, publishable } = require('../tests/account-fixture.cjs')
  const { account, directory } = cloudMock()
  const token = newPhoneKey()
  const relayConfig = {
    digest: createHash('sha256').update(token).digest('hex'),
    origin: 'https://relay.invalid',
  }
  let relay = await startRelay(relayConfig)
  const port = relay.port
  const origin = 'http://127.0.0.1:' + port
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'linku-ios-')))
  const project = path.join(dir, '测试项目')
  const desktop = path.join(dir, 'Desktop')
  const selected = path.join(desktop, '行情服务')
  let chosen = project
  // Never inspect the developer's machine, including in the non-simulator bridge test.
  process.env.CODEX_HOME = path.join(dir, 'codex')
  process.env.DSH_HOME = path.join(dir, 'dsh')
  process.env.OPENCODE_DB = path.join(dir, 'opencode.db')
  if (simulator) {
    fs.mkdirSync(path.join(selected, 'src'), { recursive: true })
    fs.mkdirSync(path.join(desktop, '报表工具'))
    fs.mkdirSync(path.join(dir, '空白项目'))
    const logs = path.join(process.env.CODEX_HOME, 'sessions')
    fs.mkdirSync(logs, { recursive: true })
    const codexId = require('node:crypto').randomUUID()
    fs.writeFileSync(
      path.join(logs, 'rollout-ui-' + codexId + '.jsonl'),
      [
        { type: 'session_meta', payload: { id: codexId, cwd: selected } },
        { type: 'response_item', payload: { role: 'user', type: 'message', content: '核对行情推送延迟' } },
        {
          type: 'response_item',
          payload: { role: 'assistant', type: 'message', content: [
            '从接收和分发两个环节核对。',
            '',
            '### 实际验证结果',
            '',
            '| 验证项 | 结果 |',
            '| --- | --- |',
            '| 收到消息 | **102 条** |',
            '| 重复消息 | 0 条 |',
            '| 状态 | 已完成 |',
            '',
            '完整记录见[更新说明](https://example.org/guide)。',
          ].join('\n') },
        },
      ]
        .map((r) => JSON.stringify(r) + '\n')
        .join('')
    )
    const dshId = require('node:crypto').randomUUID()
    const dsh = path.join(process.env.DSH_HOME, 'sessions', dshId)
    fs.mkdirSync(dsh, { recursive: true })
    fs.writeFileSync(
      path.join(dsh, 'session.v4.jsonl.zstd'),
      require('node:zlib').zstdCompressSync(
        Buffer.from(
          [
            { type: 'session', id: dshId, cwd: path.join(desktop, '报表工具') },
            { type: 'user/message', data: { role: 'user', content: '整理接口文档' } },
            { type: 'assistant/message', data: { role: 'assistant', content: '已整理' } },
          ]
            .map((r) => JSON.stringify(r) + '\n')
            .join('')
        )
      )
    )
  }
  fs.mkdirSync(project)
  const entry = path.join(project, 'app.ts')
  fs.writeFileSync(entry, "export const mode = 'draft'\n")
  fs.mkdirSync(path.join(project, 'src'))
  fs.writeFileSync(path.join(project, 'README.md'), '# linku\n\n项目测试入口\n')
  const tools = { diff: true, models: true, files: true, upload: true, terminal: true }
  let host, fixture
  const executions = []
  const local = {
    id: 'default',
    label: '本机 Codex',
    directory: 'api',
    base: 'codex-local',
    models: [{ id: 'codex-local', efforts: ['low', 'medium', 'high'], defaultEffort: 'medium' }],
  }
  let failOnce = simulator
  let releaseQueue
  const queueGate = new Promise((resolve) => { releaseQueue = resolve })
  const queueEvents = []
  let requestApproval
  const ready = new Promise((resolve) => {
    requestApproval = resolve
  })
  try {
    if (!simulator) {
      // The first, restricted pairing must see none of these records. The
      // personal pairing checks the Swift client joins multiple encrypted pages.
      const workspace = require('../build/host/data').seed()
      workspace.threads = Array.from({ length: 1030 }, (_, i) => ({
        id: require('node:crypto').randomUUID(),
        engine: 'Codex',
        title: '历史会话 ' + i,
        at: 1700000000000 + i,
        privateLocal: true,
        pairs: [{ q: 'Q' + i, a: 'A' + i, at: 1700000000000.25 + i, status: 'done', inherited: true }],
      }))
      fs.mkdirSync(path.join(dir, 'workspace'))
      fs.writeFileSync(path.join(dir, 'workspace', 'workspace.json'), JSON.stringify(workspace))
    }
    host = await start({
      dir: path.join(dir, 'workspace'),
      desktopDir: simulator ? desktop : undefined,
      desktopAccount: simulator ? undefined : account,
      environment: {},
      makeCatalog: () => ({
        list: async () => [local],
        refresh: async (id) => {
          assert.equal(id, local.id)
          if (failOnce) {
            failOnce = false
            throw Error('offline during first lookup')
          }
          if (!local.checkedAt) {
            local.models.push({
              id: 'codex-pro',
              efforts: ['medium', 'high', 'xhigh'],
              fast: true,
              defaultEffort: 'high',
            })
            local.checkedAt = Date.now()
          }
          return local
        },
        select: async (engine, id = 'default', model = '', serviceTier) => ({
          id,
          label: engine,
          model,
          serviceTier,
        }),
      }),
      installed: { Codex: true, DSH: true, OpenCode: true },
      chooseDirectory: async () => chosen,
      vault: { encryptString: (s) => Buffer.from(s), decryptString: (b) => b.toString() },
      runner: async (_, engine, prompt, signal, options) => {
        if (prompt.includes('隐藏的本机会话')) return 'hidden'
        if (simulator) {
          if (prompt.includes('检查发布前的变更') && options.write) {
            // Avoid expiring the real approval deadline during Xcode startup.
            await ready
            if (signal.aborted) return 'stopped'
            console.log('Requesting simulator approval')
            const ok = await options.approve({
              kind: 'command',
              detail: 'npm test',
              reason: '运行项目测试，确认本轮改动未影响现有功能。',
            })
            console.log('Approval answered:', ok)
            if (ok) fs.writeFileSync(entry, "export const mode = 'ready'\nexport const verified = true\n")
            return ok ? '审批已完成' : '已拒绝'
          }
          if (prompt.includes('Queued note')) {
            queueEvents.push('queued')
            return '排队消息已执行'
          }
          if (prompt.includes('Hello from iPhone')) {
            console.log('Phone follow-up received')
            assert.equal(options.config.model, 'codex-pro')
            executions.push(options.write)
            options.registerSteer(async (message) => { queueEvents.push(message) })
            await queueGate
            return '收到手机的续聊'
          }
          return '从项目根目录执行测试。\n\n**命令示例**\n\n\x60\x60\x60bash\nnpm test\n\x60\x60\x60\n\n单独运行一组用例时，指定测试文件即可。'
        }
        executions.push(options.write)
        if (options.write) {
          assert.equal(options.config.model, 'codex-pro')
          assert.equal(options.effort, 'high')
          assert.equal(options.config.serviceTier, 'priority')
          fs.writeFileSync(entry, "export const mode = 'ready'\n")
          if (!(await options.approve({ kind: 'command', detail: 'npm test' }))) return 'cancelled'
          const answers = await options.askUser([{ id: 'first', header: '选择', question: '继续？' }], signal)
          return '已选 ' + answers[0]
        }
        await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }))
        return 'stopped'
      },
    })
    async function own(name, body = {}) {
      const res = await fetch(host.origin + '/api/' + name, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer ' + host.url.split('#key=')[1],
        },
        body: JSON.stringify(body),
      })
      assert.equal(res.status, 200, name)
      return res.json()
    }
    await own('phone-connect', { action: 'configure', origin, token })
    for (let i = 0; i < 100 && (await own('state')).phone.phase !== 'online'; i++) await sleep(50)
    const projectId = (await own('add-project')).id
    await own('private', { question: '隐藏的本机会话', engine: 'DSH', projectId })
    const request = await own('phone-invite', { name: 'iPhone' })
    if (simulator) {
      chosen = path.join(dir, '空白项目')
      await own('add-project')
      const first = await own('private', { question: '整理项目的测试入口', engine: 'Codex', projectId })
      const second = await own('private', { question: '梳理权限校验流程', engine: 'DSH' })
      const third = await own('private', { question: '优化会话列表滚动', engine: 'OpenCode', projectId })
      const fourth = await own('private', {
        question: '检查发布前的变更',
        engine: 'Codex',
        projectId,
        write: true,
        confirmWrite: projectId,
      })
      const ids = [first.id, second.id, third.id, fourth.id]
      const { PHONE, RUNNER_TEMP } = process.env
      assert.ok(PHONE && RUNNER_TEMP && process.platform === 'darwin')
      const captures = new Set([
        'sessions',
        'sign-in',
        'conversation',
        'queue',
        'review',
        'device',
        'updates',
        'personal',
        'projects',
        'projects-night',
        'project-menu',
        'folders',
        'history',
        'imported',
        'model',
        'diff',
        'files',
        'terminal',
        'night',
        'nightdiff',
        'preview',
        'export',
      ])
      let delivered = false
      let outage = 'pending'
      async function serveTest(req, res) {
        res.setHeader('cache-control', 'no-store')
        if (req.method === 'GET' && req.url === '/invitation' && !delivered) {
          delivered = true
          res.end(request.code)
          return
        }
        if (req.url === '/approve' && delivered) {
          requestApproval()
          res.end('ok')
          return
        }
        if (req.method === 'GET' && req.url === '/trust-phone' && delivered && !captures.has('sessions')) {
          await own('remote-rights', {
            id: request.id,
            ids: [],
            personal: true,
            start: true,
            models: true,
            reply: true,
          })
          res.end('ok')
          return
        }
        if (req.method === 'GET' && req.url === '/finish-turn' && !captures.has('queue')) {
          releaseQueue()
          res.end('ok')
          return
        }
        const name = req.url.slice(1)
        // A real loopback outage freezes the composer but must not clear this
        // conversation, grant more access or replay a request on reconnection.
        if (req.method === 'GET' && !captures.has('conversation')) {
          if (name === 'pause-relay' && outage === 'pending') {
            outage = 'pausing'
            await relay.close()
            relay = undefined
            outage = 'paused'
            res.end('offline')
            return
          }
          if (name === 'resume-relay' && outage === 'paused') {
            outage = 'resuming'
            relay = await startRelay({ ...relayConfig, port })
            outage = 'restored'
            res.end('started')
            return
          }
        }
        if (req.method === 'GET' && (name === 'dark' || name === 'light')) {
          console.log('Testing', name, 'appearance')
          // UI and screenshot commands can take several seconds on busy runners.
          // Keep the relay event loop available while the simulator is working.
          await run('xcrun', ['simctl', 'ui', PHONE, 'appearance', name])
          res.end('ok')
          return
        }
        // iOS 26 may show a blank document service or the Locations list
        // before entering On My iPhone. Only the ready picker has a filled
        // blue confirmation button in the navigation row. The simulator
        // capture is isolated from the pairing flow and no user data is used.
        if (req.method === 'GET' && name === 'picker-ready' && !captures.has('preview')) {
          const file = path.join(RUNNER_TEMP, 'export.png')
          await run('xcrun', ['simctl', 'io', PHONE, 'screenshot', file])
          require('sharp')(file)
            .resize(200, 430, { fit: 'fill' })
            .extract({ top: 40, left: 155, width: 41, height: 29 })
            .removeAlpha()
            .raw()
            .toBuffer()
            .then((rgb) => {
              let blue = 0
              for (let i = 0; i < rgb.length; i += 3)
                if (rgb[i + 2] > 180 && rgb[i] < 120 && rgb[i + 1] < 165) blue++
              res.end(blue > 220 ? 'ready' : 'loading')
            })
            .catch(() => res.end('loading'))
          return
        }
        if (req.method === 'GET' && captures.delete(name)) {
          await run('xcrun', ['simctl', 'io', PHONE, 'screenshot', path.join(RUNNER_TEMP, name + '.png')])
          console.log('Captured', name)
          res.end('ok')
          return
        }
        res.writeHead(404)
        res.end()
      }
      fixture = http.createServer((req, res) => {
        serveTest(req, res).catch(() => {
          res.writeHead(500)
          res.end('Simulator fixture failed')
        })
      })
      await new Promise((resolve, reject) =>
        fixture.once('error', reject).listen(19772, '127.0.0.1', resolve)
      )
      const test = spawn(
        'xcodebuild',
        [
          '-quiet',
          '-project',
          'ios/linku.xcodeproj',
          '-scheme',
          'linku',
          '-destination',
          'platform=iOS Simulator,id=' + PHONE,
          '-derivedDataPath',
          path.join(RUNNER_TEMP, 'ios'),
          '-resultBundlePath',
          path.join(RUNNER_TEMP, 'phone.xcresult'),
          '-parallel-testing-enabled',
          'NO',
          '-only-testing:linkuUITests',
          'test',
        ],
        { stdio: 'inherit' }
      )
      let exited = false
      const result = new Promise((resolve, reject) => {
        test.on('error', reject)
        test.on('close', (code) => {
          exited = true
          resolve(code)
        })
      })
      for (let i = 0; i < 1600 && !exited; i++) {
        if (delivered && (await own('state')).devices.some((d) => d.id === request.id)) {
          await own('remote-rights', {
            id: request.id,
            ids,
            ...tools,
            projects: [projectId],
            approve: true,
            answer: true,
            start: true,
            edit: true,
            reply: true,
            stop: true,
          })
          break
        }
        await sleep(150)
      }
      const exit = await result
      if (exit !== 0) {
        if (captures.has('sessions') === false) {
          // Only capture the isolated fixture after pairing, never the invitation.
          execFileSync('xcrun', ['simctl', 'io', PHONE, 'screenshot', path.join(RUNNER_TEMP, 'failure.png')])
        }
        const output = execFileSync(
          'xcrun',
          [
            'xcresulttool',
            'get',
            'test-results',
            'summary',
            '--path',
            path.join(RUNNER_TEMP, 'phone.xcresult'),
          ],
          { encoding: 'utf8' }
        )
        console.error(
          JSON.parse(output).testFailures?.map((f) => f.failureText.replaceAll(request.code, '<test>'))
        )
      }
      assert.equal(exit, 0)
      assert.equal(captures.size, 0)
      assert.equal(outage, 'restored')
      assert.deepEqual(executions, [false])
      assert.deepEqual(queueEvents, ['Guide now', 'queued'])
      const after = await own('state')
      assert.equal(after.projects[0].dir, selected)
      assert.equal(after.threads.filter((t) => t.nativeImport && t.title === '整理接口文档').length, 1)
      assert.equal(after.threads.filter((t) => t.nativeImport && t.title === '核对行情推送延迟').length, 1)
      assert.equal((await own('state')).devices.length, 0)
      console.log('iPhone Simulator UI passed')
      return
    }
    await own('account', { op: 'connect', origin: service, key: publishable })
    await own('account', { op: 'login', provider: 'google' })
    await own('phone-connect', { action: 'discover' })
    for (let i = 0; i < 100 && (await own('state')).phone.discovery !== 'ready'; i++) await sleep(50)
    const { phoneService } = await own('account', { op: 'phone-service' })
    assert.equal(directory.size, 1)
    const row = [...directory.values()][0]
    let signedOut = false
    // Serve only synthetic login and directory data to the isolated Swift binary.
    fixture = http.createServer(async (req, res) => {
      const url = new URL(req.url, 'http://127.0.0.1')
      const content = []
      for await (const bytes of req) content.push(bytes)
      const raw = Buffer.concat(content).toString()
      const body = raw ? JSON.parse(raw) : undefined
      const send = (obj) => {
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify(obj))
      }
      assert.equal(req.headers.apikey, publishable)
      if (url.pathname === '/auth/v1/token') {
        assert.equal(req.method, 'POST')
        assert.equal(url.searchParams.get('grant_type'), 'pkce')
        assert.equal(createHash('sha256').update(body.code_verifier).digest('base64url'), body.auth_code)
        return send({ access_token: 'device-test-session' })
      }
      assert.equal(req.headers.authorization, 'Bearer device-test-session')
      if (url.pathname === '/auth/v1/user')
        return send({ id: row.owner, app_metadata: { provider: 'google' } })
      if (url.pathname === '/auth/v1/logout') {
        assert.equal(url.searchParams.get('scope'), 'local')
        signedOut = true
        return send({})
      }
      assert.equal(url.pathname, '/rest/v1/linku_phone_directory')
      assert.equal(url.searchParams.get('owner'), 'eq.' + row.owner)
      if (req.method === 'GET') return send([row, { ...row, owner: require('node:crypto').randomUUID() }])
      assert.equal(req.method, 'PATCH')
      for (const name of ['slot', 'invitation', 'desktop_key'])
        assert.equal(url.searchParams.get(name), 'eq.' + row[name])
      assert.deepEqual(Object.keys(body), ['phone_key'])
      row.phone_key = body.phone_key
      return send([row])
    })
    await new Promise((resolve, reject) => fixture.once('error', reject).listen(0, '127.0.0.1', resolve))
    const swift = spawn(process.argv[2], [], { stdio: ['pipe', 'inherit', 'inherit'] })
    let exited = false
    const result = new Promise((resolve, reject) => {
      swift.on('error', reject)
      swift.on('close', (code) => {
        exited = true
        resolve(code)
      })
    })
    swift.stdin.write(request.code + '\n')
    for (let i = 0; i < 120 && !exited; i++) {
      const device = (await own('state')).devices.find((d) => d.id === request.id)
      if (device) {
        await own('remote-rights', {
          id: request.id,
          ids: [],
          ...tools,
          projects: [projectId],
          approve: true,
          answer: true,
          start: true,
          edit: true,
          reply: true,
          stop: true,
        })
        const second = await own('phone-invite', { name: '个人手机', personal: true })
        swift.stdin.end([second.code, phoneService, fixture.address().port, ''].join('\n'))
        break
      }
      await sleep(45)
    }
    assert.equal(await result, 0)
    assert.ok(signedOut)
    assert.notEqual(directory.get(row.slot)?.invitation, row.invitation)
    assert.deepEqual(executions, [true, false])
    assert.deepEqual(fs.readFileSync(path.join(project, 'iPhone.bin')), Buffer.alloc(49157, 42))
    assert.equal((await own('state')).devices.length, 0)
  } finally {
    requestApproval()
    fixture?.close()
    fixture?.closeAllConnections()
    host?.close()
    await relay?.close()
    await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 4 })
  }
}
verify().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
