const { test } = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const os = require('node:os')
const fs = require('node:fs')
const { seed } = require('../build/host/data')
const { start } = require('../build/host/server')
const { CloudAccount } = require('../build/host/cloud-account')
const { personalAccount } = require('../build/host/account')
const { portableProfile, sealProfile, openProfile } = require('../build/host/portable-profile')

function directory(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'linku-profile-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}
const portablePassword = 'example passphrase 47'
const { cloudMock, origin, publishable, vault } = require('./account-fixture.cjs')

test('personal preferences: encrypt only opted-in fields; reject corrupt data, wrong password and credentials', async () => {
  const w = seed()
  w.name = '工作台用户'
  w.preferences = { theme: 'dark', engine: 'DSH', teamUI: true, sidebarWidth: 401 }
  w.snippets = [{ name: '整理', text: '整理笔记', secret: 'not-portable' }]
  w.threads = [{ title: 'private-chat' }]
  w.devices = [{ token: 'private-token' }]
  w.projects = [{ dir: 'private-project' }]
  w.drafts = { t: 'private-draft' }
  const profile = portableProfile(w, false)
  assert.deepEqual(Object.keys(profile).sort(), ['at', 'name', 'prefs'])
  assert.equal(profile.prefs.teamUI, undefined)
  assert.equal(profile.prefs.sidebarWidth, undefined)
  const included = portableProfile(w, true)
  assert.deepEqual(included.snippets, [{ name: '整理', text: '整理笔记' }])
  const saved = await sealProfile(included, portablePassword)
  assert.doesNotMatch(saved, /整理|工作台用户|private-/)
  assert.notEqual(await sealProfile(included, portablePassword), saved)
  assert.deepEqual(await openProfile(saved, portablePassword), included)
  await assert.rejects(openProfile(saved, 'a different password'), /密码/)
  await assert.rejects(openProfile(saved.slice(0, 80) + '%' + saved.slice(80), portablePassword), /不完整/)
  await assert.rejects(openProfile('bad-format', portablePassword), /加密设置/)
  await assert.rejects(sealProfile(profile, 'short'), /10/)
  w.snippets = [{ name: '凭据', text: 'password=private-token' }]
  assert.throws(() => portableProfile(w, true), /凭据/)
  assert.doesNotThrow(() => portableProfile(w, false))
})

test('desktop profile restore requires preview, a current ticket and local confirmation; never overwrites an existing file', async (t) => {
  const dir = directory(t)
  const file = path.join(dir, 'test.linku')
  const w = seed()
  const first = '第一台电脑'
  w.name = first
  w.snippets = [{ name: '样例', text: '收集要点' }]
  let saves = 0
  const { run, close } = personalAccount({
    dir,
    desktop: { choose: () => file },
    workspace: () => w,
    save: () => saves++,
  })
  t.after(close)
  await run({ op: 'export', snippets: true, passphrase: portablePassword })
  await assert.rejects(run({ op: 'export', snippets: true, passphrase: portablePassword }), /文件已存在/)
  w.name = '第二台电脑'
  w.snippets = [{ name: '本机', text: '保留' }]
  w.preferences = { theme: 'dark', sidebarWidth: 349, teamUI: true }
  w.drafts = { test: '不发送' }
  const read = () => run({ op: 'import', passphrase: portablePassword })
  const result = await read()
  assert.equal(w.name, '第二台电脑')
  assert.equal(result.preview.name, first)
  assert.equal(result.preview.snippets, 1)
  assert.doesNotMatch(JSON.stringify(result), /收集要点/)
  await assert.rejects(run({ op: 'apply', ticket: 'forged' }), /已失效/)
  w.name = '保留变更'
  await assert.rejects(run({ op: 'apply', ticket: result.preview.ticket }), /有变化/)
  const { preview } = await read()
  await run({ op: 'apply', ticket: preview.ticket, snippets: false })
  assert.equal(saves, 1)
  assert.equal(w.name, first)
  assert.equal(w.preferences.teamUI, true)
  assert.equal(w.preferences.sidebarWidth, 349)
  assert.equal(w.preferences.theme, 'system')
  assert.equal(w.snippets[0].name, '本机')
  assert.deepEqual(w.drafts, { test: '不发送' })
  await assert.rejects(run({ op: 'apply', ticket: preview.ticket }), /失效/)
})

test('OAuth: use a loopback PKCE exchange, verify both providers, isolate sessions, refresh and reject stale cloud writes', async (t) => {
  const dir = directory(t)
  const w = seed()
  w.name = '工作台用户'
  const { account, traffic } = cloudMock()
  const make = () => personalAccount({ dir, desktop: account, vault, workspace: () => w, save: () => {} })
  let service = make()
  t.after(() => service.close())
  const run = (req) => service.run(req)
  assert.equal((await run({ op: 'state' })).identity, undefined)
  await assert.rejects(run({ op: 'connect', key: 'service-role-secret', origin }), /可发布/)
  await assert.rejects(run({ op: 'connect', key: publishable, origin: 'https://attacker.example' }), /可发布/)
  assert.equal(traffic.length, 0)
  assert.deepEqual((await run({ op: 'connect', key: publishable, origin })).providers, ['google', 'apple'])
  const google = await run({ op: 'login', provider: 'google' })
  assert.equal(google.identity.provider, 'google')
  assert.doesNotMatch(JSON.stringify(google), /publishable|access-only|refresh-only/)
  const stored = path.join(dir, 'account.bin')
  const file = fs.readFileSync(stored)
  assert.doesNotMatch(file.toString(), /access-only|refresh-only|example.invalid/)
  const data = JSON.parse(vault.decryptString(file))
  data.login.expires = 1
  fs.writeFileSync(stored, vault.encryptString(JSON.stringify(data)))
  service.close()
  service = make()
  assert.equal((await run({ op: 'state' })).identity.provider, 'google')
  assert.equal((await run({ op: 'check' })).remote, null)
  assert.equal(traffic.filter(([p]) => p === '/auth/v1/token').length, 2)
  const upload = (revision) => run({ op: 'upload', passphrase: portablePassword, snippets: false, revision })
  const created = await upload(null)
  const old = created.remote.id
  assert.equal((await run({ op: 'check' })).remote.id, old)
  await assert.rejects(upload(null), /云端已变化/)
  const next = (await upload(old)).remote.id
  assert.notEqual(next, old)
  await assert.rejects(upload(old), /云端已变化/)
  await assert.rejects(run({ op: 'remove', revision: old }), /云端已变化/)
  w.name = '本机'
  const { preview } = await run({ op: 'download', passphrase: portablePassword, revision: next })
  assert.equal(preview.name, '工作台用户')
  assert.equal(w.name, '本机')
  await run({ op: 'apply', ticket: preview.ticket, snippets: false })
  assert.equal(w.name, '工作台用户')
  await run({ op: 'remove', revision: next })
  assert.equal((await run({ op: 'check' })).remote, null)
  await run({ op: 'logout' })
  await assert.rejects(run({ op: 'check' }), /先登录/)
  assert.equal((await run({ op: 'login', provider: 'apple' })).identity.provider, 'apple')
  await run({ op: 'forget' })
  assert.equal(fs.existsSync(stored), false)
})

test('canceling sign-in closes the callback without accepting a late verification', async (t) => {
  const dir = directory(t)
  const { account } = cloudMock()
  let ready
  const started = new Promise((r) => (ready = r))
  const service = new CloudAccount(dir, vault, {
    ...account,
    open: async (url) => ready(new URL(url).searchParams.get('redirect_to')),
  })
  await service.connect(origin, publishable)
  const result = service.signIn('google')
  const callback = await started
  service.cancel()
  await assert.rejects(result, /取消/)
  await assert.rejects(fetch(callback + '?code=late-test'))
  assert.equal(service.status().identity, undefined)
})

test('account endpoints are local owner-only; web and managed deployments do not enable personal sync', async (t) => {
  const dir = directory(t)
  const { account } = cloudMock()
  const host = await start({
    dir,
    vault,
    desktopAccount: account,
    installed: { Codex: null, DSH: null, OpenCode: null },
  })
  t.after(() => host.close())
  const headers = { authorization: 'Bearer ' + host.url.split('#key=')[1], 'content-type': 'application/json' }
  const invoke = (h, b = { op: 'state' }) =>
    fetch(host.origin + '/api/account', { method: 'POST', headers: h, body: JSON.stringify(b) })
  assert.equal((await (await invoke(headers)).json()).cloud, true)
  assert.equal((await invoke({ ...headers, 'x-preview': 'support' })).status, 403)
  assert.equal((await invoke({ authorization: 'Bearer test', 'content-type': 'application/json' })).ok, false)
  const work = await invoke(headers, { op: 'connect', key: publishable, origin })
  assert.equal(work.status, 200)
  for (const name of ['workspace.json', 'audit.jsonl']) {
    if (fs.existsSync(path.join(dir, name)))
      assert.doesNotMatch(fs.readFileSync(path.join(dir, name), 'utf8'), /supabase\.co|publishable/)
  }
  const managed = directory(t),
    policy = path.join(managed, 'policy.json')
  fs.writeFileSync(policy, '{}')
  for (const options of [{ desktopAccount: account, environment: { BULLBEAR_POLICY_FILE: policy } }, {}]) {
    const h = await start({ dir: managed, vault, ...options })
    try {
      const res = await fetch(h.origin + '/api/account', {
        method: 'POST',
        headers: { ...headers, authorization: 'Bearer ' + h.url.split('#key=')[1] },
        body: '{"op":"state"}',
      })
      assert.equal((await res.json()).local, false)
    } finally {
      h.close()
    }
  }
})
