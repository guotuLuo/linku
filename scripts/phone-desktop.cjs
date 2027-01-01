// Real Electron, real OS vault, disposable profile. Never use a real session.
const { _electron } = require('playwright-core')
const { newPhoneKey, phoneKey, sealPhone, openPhone } = require('../build/shared/phone')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { randomUUID, createHash } = require('node:crypto')
const assert = require('node:assert/strict')

async function main() {
  const { startRelay } = await import('../relay/server.mjs')
  const token = newPhoneKey()
  const relayOptions = {
    digest: createHash('sha256').update(token).digest('hex'),
    origin: 'https://relay.invalid',
  }
  let backend = await startRelay(relayOptions)
  const origin = 'http://127.0.0.1:' + backend.port
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'bullbear-check-phone-')))
  const exe = process.argv[2] && path.resolve(process.argv[2])
  const env = {
    ...process.env,
    BULLBEAR_TEST_HIDDEN: '1',
    BULLBEAR_DATA: dir,
    BULLBEAR_PORT: '0',
    BULLBEAR_PUBLIC_URL: '',
  }
  const store = path.join(dir, 'store')
  fs.mkdirSync(store)
  const data = require('../build/host/data').seed()
  const project = path.join(dir, 'desktop-fixture')
  fs.mkdirSync(project)
  fs.writeFileSync(path.join(project, 'example.ts'), 'export const example = 1')
  data.projects.push({ id: 'sample', name: '桌面测试项目', dir: project, git: false })
  fs.writeFileSync(path.join(store, 'workspace.json'), JSON.stringify(data))
  const setup = path.join(store, 'phone-setup.json')
  fs.writeFileSync(setup, JSON.stringify({ token, enabled: false, origin }))
  let app, page
  const btn = (name) => page.getByRole('button', { name, exact: true }).first()
  const shot = async (name) => {
    if (process.env.LINKU_SCREENSHOTS)
      await page.screenshot({
        path: path.join(process.env.LINKU_SCREENSHOTS, name + '.png'),
        mask: [page.locator('.phoneCode img'), page.locator('input[type="password"]')],
      })
  }
  async function launch() {
    app = await _electron.launch({
      executablePath: exe || process.env.LINKU_ELECTRON_TEST || require('electron'),
      args: exe ? [] : ['.'],
      cwd: exe ? path.dirname(exe) : process.cwd(),
      env,
      chromiumSandbox: true,
      timeout: 22000,
    })
    page = await app.firstWindow({ timeout: 18000 })
    page.setDefaultTimeout(9000)
    const result = await app.evaluate(({ BrowserWindow, app, safeStorage }) => {
      const w = BrowserWindow.getAllWindows()[0]
      if (app.isPackaged) {
        w.setOpacity(0)
        w.setSkipTaskbar(true)
        w.setIgnoreMouseEvents(true)
        w.showInactive()
      }
      w.webContents.setBackgroundThrottling(false)
      return {
        version: app.getVersion(),
        crypto: safeStorage.isEncryptionAvailable(),
        socket: typeof WebSocket,
        subtle: typeof globalThis.crypto?.subtle,
      }
    })
    console.log(result)
    assert.equal(result.crypto, true)
    assert.equal(result.socket, 'function')
    assert.equal(result.subtle, 'object')
    await btn('个人设置').click()
    await btn('设备配对').click()
    await page.getByText('手机远程', { exact: true }).first().waitFor()
  }
  try {
    await launch()
    assert.equal(fs.existsSync(setup), false)
    assert.equal(fs.readFileSync(path.join(store, 'phone.bin')).includes(token), false)
    await btn('连接').click()
    await btn('配对手机').waitFor()
    const key = newPhoneKey()
    let id
    async function pair() {
      const reply = page.waitForResponse((r) => r.url().endsWith('/api/phone-invite'))
      await btn('配对手机').click()
      const invite = await (await reply).json()
      await page.locator('.phoneCode img').waitFor()
      await shot('desktop-invite')
      const [version, url, device, pass] = invite.code.split('|')
      assert.equal(version, 'linku1')
      assert.equal(url, origin)
      id = device
      assert.equal((await send({ op: 'pair', key }, pass)).id, id)
      await page.locator('.phoneSuccess').waitFor()
    }
    async function send(body, code = key) {
      const secret = await phoneKey(code)
      const request = randomUUID()
      const box = await sealPhone(secret, id, 'phone', { ...body, request })
      const response = await fetch(origin + '/v1/phone', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id, box }),
      })
      if (!response.ok) throw Error('relay ' + response.status)
      const data = await openPhone(secret, id, 'desktop', (await response.json()).box)
      assert.equal(data.request, request)
      return data
    }
    const trust = page.getByLabel('信任这台 iPhone', {exact: true})
    assert.equal(await trust.isChecked(), false)
    await trust.check()
    await pair()
    const owner = (await send({ op: 'sync' })).view
    assert.ok(owner.rights.personal && owner.rights.reply && owner.rights.start)
    assert.equal(owner.projects[0].tools,false)
    await btn('撤销').click()
    await page.getByText('还没有配对设备').waitFor()
    await btn('配对手机').waitFor()
    assert.equal(await page.locator('.phoneCode img').count(), 0)
    await assert.rejects(send({ op: 'sync' }), /401/)
    assert.equal(await trust.isChecked(), false)
    await pair()
    assert.deepEqual((await send({ op: 'sync' })).view.records, [])
    await page.locator('.deviceRights > summary').click()
    await page.getByLabel('同步全部会话和项目').check()
    await btn('保存授权').click()
    await page.locator('.deviceRights [role=status]').filter({ hasText: '已保存' }).waitFor()
    assert.equal((await send({op:'sync'})).view.rights.personal, true)
    await btn('清空选择').click()
    await page.getByLabel('新建会话', { exact: true }).check()
    await page.getByLabel('切换模型与推理等级').check()
    await page.getByLabel('查看所选会话和项目的代码变更').check()
    await page.locator('.phoneProjects summary').click()
    await page.getByLabel('桌面测试项目', { exact: true }).check()
    assert.equal(await page.getByLabel('上传新文件（不覆盖）').isEnabled(), false)
    await page.getByLabel('浏览和下载项目文件').check()
    await page.getByLabel('上传新文件（不覆盖）').check()
    await page.getByLabel('浏览和下载项目文件').uncheck()
    assert.equal(await page.getByLabel('上传新文件（不覆盖）').isChecked(), false)
    await page.getByLabel('浏览和下载项目文件').check()
    await btn('保存授权').click()
    await page.locator('.deviceRights [role=status]').filter({ hasText: '已保存' }).waitFor()
    assert.equal((await send({ op: 'sync' })).view.rights.start, true)
    const rights = (await send({ op: 'sync' })).view.rights
    assert.equal(rights.diff, true)
    assert.equal(rights.models, true)
    assert.equal(rights.terminal, false)
    assert.equal(rights.upload, false)
    assert.equal(rights.files, true)
    await shot('desktop-device')
    const port = backend.port
    await backend.close()
    await page.locator('.phoneDot.offline, .phoneDot.connecting').first().waitFor()
    const start = Date.now()
    backend = await startRelay({ ...relayOptions, port })
    await page.locator('.phoneDot.online').first().waitFor({ timeout: 23000 })
    const after = (await send({ op: 'sync' })).view
    assert.deepEqual(after.rights, rights)
    assert.equal(after.projects[0].name, '桌面测试项目')
    assert.deepEqual(after.records, [])
    console.log('Relay restart: paired device synced in ' + (Date.now() - start) + ' ms with unchanged grants')
    // Use a disposable account in the test vault. No actual account, DNS
    // request, system login or system clipboard is used for these checks.
    const sandboxAccount = {
      origin: 'https://mock-desktop.supabase.co',
      key: 'sb_publishable_' + 'fixture'.repeat(4),
      providers: ['apple'],
      login: { id:randomUUID(),email:'sample@example.invalid',provider:'apple',access:'local',refresh:'none',expires:Date.now()+1_800_000 },
    }
    const encrypted = await app.evaluate(({ safeStorage }, account) =>
      safeStorage.encryptString(JSON.stringify(account)).toString('base64'), sandboxAccount)
    await app.close()
    app = undefined
    fs.writeFileSync(path.join(store,'account.bin'), Buffer.from(encrypted,'base64'))
    await launch()
    await app.evaluate(({net}, service) => {
      net.fetch = async (url, init) => {
        if (!String(url).startsWith(service+'/rest/v1/linku_phone_directory?')) throw Error('Unexpected service')
        if(init.method==='POST') return Response.json([JSON.parse(init.body)])
        if(init.method==='DELETE') return Response.json([])
        throw Error('Unexpected method')
      }
    }, sandboxAccount.origin)
    await btn('配对手机').waitFor()
    assert.equal((await send({ op: 'sync' })).view.rights.start, true)
    await btn('撤销').click()
    await page.getByText('还没有配对设备').waitFor()
    await assert.rejects(send({ op: 'sync' }), /401/)
    const discovery = page.getByRole('switch', {name:'同账号免扫码连接'})
    assert.equal(await discovery.isChecked(),false)
    await discovery.click()
    await btn('复制登录配置').waitFor()
    await discovery.scrollIntoViewIfNeeded()
    await shot('desktop-account')
    const expected = ['linku-login',sandboxAccount.origin,sandboxAccount.key,'apple'].join('|')
    await page.evaluate(value=>{
      Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{
        if(text!==value) throw Error('unexpected public configuration')
      }}})
    },expected)
    await btn('复制登录配置').click()
    await btn('已复制').waitFor()
    await discovery.click()
    await btn('已复制').waitFor({state:'hidden'})
    assert.equal(await discovery.isChecked(),false)
    console.log('Same-account discovery, public client configuration and stop passed')
    await btn('断开').click()
    await btn('连接').waitFor()
    console.log(
      'Native desktop setup, encrypted persistence, pair, permission, relaunch, revoke and disconnect OK'
    )
  } catch (e) {
    if (page && !page.isClosed()) await shot('desktop-error').catch(() => {})
    throw e
  } finally {
    if (app) await app.close()
    await backend.close()
    await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 4 })
  }
}
main().catch((e) => {
  console.error(
    e.message,
    e.stack
      ?.split('\n')
      .filter((s) => s.includes('phone-desktop.cjs'))
      .join('\n')
  )
  process.exitCode = 1
})
