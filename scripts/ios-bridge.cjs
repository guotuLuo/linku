// Cross-platform smoke test. Only a randomly created, isolated desktop is used.
const { start } = require('../build/host/server')
const { newPhoneKey } = require('../build/shared/phone')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { spawn } = require('node:child_process')

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
async function verify() {
  const { startRelay } = await import('../relay/server.mjs')
  const token = newPhoneKey()
  const relay = await startRelay({
    digest: createHash('sha256').update(token).digest('hex'),
    origin: 'https://relay.invalid',
  })
  const origin = 'http://127.0.0.1:' + relay.port
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'linku-ios-')))
  const project = path.join(dir, '测试项目')
  fs.mkdirSync(project)
  let host
  const executions = []
  try {
    host = await start({
      dir,
      environment: {},
      installed: { Codex: true, DSH: true, OpenCode: true },
      chooseDirectory: async () => project,
      vault: { encryptString: (s) => Buffer.from(s), decryptString: (b) => b.toString() },
      runner: async (_, engine, prompt, signal, options) => {
        if (prompt.includes('隐藏的本机会话')) return 'hidden'
        executions.push(options.write)
        if (options.write) {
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
        headers: { 'content-type': 'application/json', authorization: 'Bearer ' + host.url.split('#key=')[1] },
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
    const swift = spawn(process.argv[2], [], { stdio: ['pipe', 'inherit', 'inherit'] })
    let exited = false
    const result = new Promise((resolve, reject) => {
      swift.on('error', reject)
      swift.on('close', (code) => {
        exited = true
        resolve(code)
      })
    })
    swift.stdin.end(request.code + '\n')
    for (let i = 0; i < 120 && !exited; i++) {
      const device = (await own('state')).devices.find((d) => d.id === request.id)
      if (device) {
        await own('remote-rights', {
          id: request.id,
          ids: [],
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
      await sleep(45)
    }
    assert.equal(await result, 0)
    assert.deepEqual(executions, [true, false])
    assert.equal((await own('state')).devices.length, 0)
  } finally {
    host?.close()
    await relay.close()
    await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 4 })
  }
}
verify().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
