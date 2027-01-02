// Compare native title bars, focus and both palettes with identical synthetic
// histories. Run after npm run build, optionally pass a packaged app executable.
const { _electron } = require('playwright-core')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const { seed } = require('../build/host/data')
const { version } = require('../package.json')

// Replace only the OS browser and menu sinks. Real input must cross the
// isolated preload and the native allowlist. No URL leaves the test machine.
async function verifyAnswerLink(app, page) {
  const link = page.getByRole('link', { name: '更新说明' })
  const address = 'https://example.invalid/docs?q=1&lang=zh#intro'
  await link.waitFor()
  await page.getByRole('button', { name: '复制表格' }).waitFor()
  const before = page.url()
  await app.evaluate(({shell, Menu, BrowserWindow}) => {
    const original = shell.openExternal, popup = Menu.prototype.popup
    const state = globalThis.replyTest = { links: [], labels: [], selected: null }
    const contents = BrowserWindow.getAllWindows()[0].webContents
    // macOS can select link text on right-click. Verify the actual selection.
    const capture = (_event, params) => { state.selected = Boolean(params.selectionText) }
    contents.once('context-menu', capture)
    shell.openExternal = async url => { state.links.push(url) }
    Menu.prototype.popup = function () { state.labels = this.items.map(i => i.label) }
    state.restore = () => {
      contents.removeListener('context-menu', capture)
      shell.openExternal = original
      Menu.prototype.popup = popup
    }
  })
  const read = () => app.evaluate(() => [globalThis.replyTest.links, globalThis.replyTest.labels, globalThis.replyTest.selected])
  try {
    await link.evaluate(a => a.click())
    await page.waitForTimeout(90)
    assert.deepEqual((await read())[0],[])
    await link.click()
    await link.press('Enter')
    await link.click({ button:'middle' })
    await link.click({ button:'right' })
    for (let i=0;i<25 && !(await read())[1].length;i++) await page.waitForTimeout(80)
    const [opened, labels, selected] = await read()
    assert.equal(typeof selected, 'boolean')
    assert.deepEqual(opened, [address, address, address])
    assert.deepEqual(labels, ['在浏览器中打开', '复制链接地址', ...(selected ? ['复制所选文字'] : [])])
    await link.evaluate(a => a.setAttribute('href','file:///invalid'))
    await link.click()
    await page.waitForTimeout(90)
    assert.equal((await read())[0].length,3)
    assert.equal(page.url(),before)
    assert.equal(app.windows().length,1)
    console.log('Answer links: native click, Enter, middle button, copy menu and blocked targets passed')
  } finally {
    await app.evaluate(() => { globalThis.replyTest.restore(); delete globalThis.replyTest })
  }
}

async function verify(root, provider, requests) {
  const home = path.join(root, 'codex')
  fs.mkdirSync(home)
  fs.writeFileSync(
    path.join(home, 'config.toml'),
    [
      'model = "codex-sol"',
      'model_provider = "test"',
      '[model_providers.test]',
      'name = "test"',
      'env_key = "DEMO_MODEL_KEY"',
      'base_url = "http://127.0.0.1:' + provider.address().port + '/v1"',
    ].join('\n')
  )
  fs.writeFileSync(path.join(home, '.env'), 'DEMO_MODEL_KEY=demo-local-fixture')
  fs.writeFileSync(
    path.join(home, 'other.config.toml'),
    [
      'model = "other-base"',
      'model_provider = "other"',
      '[model_providers.other]',
      'env_key = "SECOND_MODEL_KEY"',
      'base_url = "http://127.0.0.1:' + provider.address().port + '/v1"',
    ].join('\n')
  )
  const workspace = seed()
  const directory = path.join(root, 'store')
  const shots = process.env.LINKU_SCREENSHOTS
  fs.mkdirSync(directory)
  if (shots) fs.mkdirSync(shots, { recursive: true })
  const samples = ['linku', 'market-data', 'design-system']
  for (const name of samples) {
    const dir = path.join(root, name)
    fs.mkdirSync(path.join(dir, 'src'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'src', 'index.ts'), 'export const version = "1.0"')
    fs.writeFileSync(path.join(dir, 'README.md'), '# ' + name)
    workspace.projects.push({ id: name, name, dir, git: false })
  }
  workspace.lastProjectId = samples[0]
  const sessions = path.join(home, 'sessions')
  fs.mkdirSync(sessions)
  for (const [i, text] of ['修复任务列表状态同步', '梳理工作区切换逻辑', '补充导航回归测试'].entries()) {
    const id = require('node:crypto').randomUUID()
    const rows = [
      {type:'session_meta',payload:{id,cwd:workspace.projects[0].dir}},
      {type:'response_item',payload:{role:'user',type:'message',content:text}},
      {type:'response_item',payload:{role:'assistant',type:'message',content:'来自本机的示例记录'}},
    ]
    const file = path.join(sessions,'rollout-demo-'+id+'.jsonl')
    fs.writeFileSync(file,rows.map(x=>JSON.stringify(x)).join('\n')+'\n')
    const when = new Date(Date.now()-60000*(i+1))
    fs.utimesSync(file,when,when)
  }
  const dsh = path.join(root,'dsh')
  const dshId = require('node:crypto').randomUUID()
  const dshSession = path.join(dsh,'sessions',dshId)
  fs.mkdirSync(dshSession,{recursive:true})
  fs.writeFileSync(path.join(dshSession,'session.v4.jsonl.zstd'),require('node:zlib').zstdCompressSync(Buffer.from([
    {type:'session',id:dshId,cwd:workspace.projects[0].dir},
    {type:'user/message',data:{role:'user',content:'核对重连逻辑'}},
    {type:'assistant/message',data:{role:'assistant',content:'DSH 模拟记录'}},
  ].map(r=>JSON.stringify(r)+'\n').join(''))))
  const answer = [
    '已给本地队列加上断线恢复。重新连接时会先核对任务状态，避免重复执行。',
    '',
    '### 恢复逻辑',
    '',
    '在 §src/queue.ts§ 里，只有还没有回执的任务会继续执行。',
    '',
    '§§§typescript',
    'export function pending(tasks: Task[]) {',
    "  return tasks.filter(task => task.status === 'queued')",
    '}',
    '§§§',
    '',
    '**验证通过** · 重连后保留原顺序，已完成的任务保持不变。',
  ]
    .join('\n')
    .replaceAll('§', '\x60')
  for (const [i, [engine, title, projectId]] of [
    ['Codex', '修复消息队列重复执行', 'linku'],
    ['DSH', '重新整理移动端导航', 'linku'],
    ['OpenCode', '补充会话同步测试', 'linku'],
    ['Codex', '检查构建脚本', 'linku'],
    ['DSH', '整理行情推送字段', 'market-data'],
    ['Codex', '完善周报模板'],
    ['DSH', '梳理本周待办事项'],
    ['OpenCode', '解释这段 TypeScript'],
  ].entries()) {
    const at = Date.now() - (i + 1) * 60000
    const pair = {
      q: i ? title : '断线之后让队列继续执行，记得处理重复消息。',
      a: i === 2 ? '已整理完成。查看[更新说明](https://example.invalid/docs?q=1&lang=zh#intro)\n\n| 版本 | 检查 |\n|---|---|\n| 本机 | 通过 |' : i ? '已整理完成。' : answer,
      at,
      status: 'done',
      duration: 16300,
      actualModel: 'codex-local',
      usage: { input: 3721, output: 462, cached: 2870, total: 4183 },
    }
    workspace.threads.push({ id: 'sample-' + i, engine, title, projectId, at, pairs: [pair] })
  }
  fs.writeFileSync(path.join(directory, 'workspace.json'), JSON.stringify(workspace))
  const target = process.argv[2] && path.resolve(process.argv[2])
  const app = await _electron.launch({
    executablePath: target || process.env.LINKU_ELECTRON_TEST || require('electron'),
    args: target ? [] : ['.'],
    cwd: target ? path.dirname(target) : process.cwd(),
    timeout: 30000,
    env: {
      ...process.env,
      BULLBEAR_TEST_HIDDEN: '1',
      BULLBEAR_DATA: root,
      BULLBEAR_CODEX: process.execPath,
      BULLBEAR_DSH: process.execPath,
      SECOND_MODEL_KEY: 'alternate-fixture',
      CODEX_HOME: home,
      DSH_HOME: dsh,
      OPENCODE_DB: path.join(root,'opencode.db'),
      XDG_DATA_HOME: path.join(root,'xdg'),
      BULLBEAR_PORT: '0',
      BULLBEAR_PUBLIC_URL: '',
    },
    chromiumSandbox: true,
  })
  try {
    const page = await app.firstWindow({ timeout: 20000 })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.setDefaultTimeout(10000)
    const info = await app.evaluate(({ app, BrowserWindow, Menu }) => {
      const w = BrowserWindow.getAllWindows()[0]
      w.webContents.setBackgroundThrottling(false)
      if (app.isPackaged || process.platform === 'darwin') {
        if (process.platform === 'win32') w.setOpacity(0)
        w.setSkipTaskbar(true)
        w.setIgnoreMouseEvents(true)
        w.showInactive()
      }
      return { version: app.getVersion(), packaged: app.isPackaged, menus: !!Menu.getApplicationMenu() }
    })
    await page.waitForFunction(() => performance.getEntriesByName('linku-launch').length === 1)
    const startup = await page.evaluate(() => {
      const frame = document.getElementById('desktopLaunch')
      if (!frame) return null
      const arc = frame.querySelector('path')
      return {
        centered: Math.abs(frame.querySelector('circle').getBoundingClientRect().width - 59.5) < 1 &&
          getComputedStyle(arc).strokeWidth === '10px',
        visible: frame.checkVisibility() && frame.clientWidth === innerWidth && frame.clientHeight === innerHeight,
        background: getComputedStyle(frame).backgroundColor,
        ring: frame.querySelector('circle').getAttribute('stroke'),
        arc: arc.getAttribute('stroke'),
        reduced: matchMedia('(prefers-reduced-motion: reduce)').matches,
        rotation: arc.getAnimations()[0]?.effect?.getKeyframes().at(-1)?.transform,
      }
    })
    if (startup) {
      assert.ok(startup.centered, 'Launch mark retains its own stroke and scale')
      assert.ok(startup.visible, 'Launch cover fills the visible client area')
      assert.equal(startup.background, 'rgb(0, 0, 0)')
      assert.equal(startup.ring, '#fff')
      assert.equal(startup.arc, '#287bff')
      if (!startup.reduced) assert.match(startup.rotation, /rotate\((?:1turn|360deg)\)/)
      if (shots) {
        const png = await app.evaluate(async ({ BrowserWindow }) =>
          (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'))
        fs.writeFileSync(path.join(shots, 'desktop-launch.png'), Buffer.from(png, 'base64'))
      }
    }
    await page.waitForFunction(() => performance.getEntriesByName('linku-ready').length === 1)
    assert.equal(await page.locator('#desktopLaunch, #root[inert]').count(), 0)
    assert.equal(info.version, version)
    if (target) assert.ok(info.packaged)
    if (process.platform === 'darwin') assert.ok(info.menus)
    const button = (name) => page.getByRole('button', { name, exact: true }).first()
    const shot = async (name) => {
      if (!shots) return
      await page.evaluate(() => document.fonts.ready.then(() => true))
      await page.waitForTimeout(240)
      if (!target && process.platform === 'win32') {
        const png = await app.evaluate(async ({ BrowserWindow }) =>
          (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64')
        )
        fs.writeFileSync(path.join(shots, 'desktop-' + name + '.png'), Buffer.from(png, 'base64'))
      } else
        await page.screenshot({ path: path.join(shots, 'desktop-' + name + '.png'), animations: 'disabled' })
    }
    const theme = async (colorScheme) => {
      await page.emulateMedia({ colorScheme })
      await page.waitForFunction((v) => document.documentElement.dataset.theme === v, colorScheme)
    }
    const check = async () => {
      const box = await page.locator('.inputPanel:visible').first().boundingBox()
      const size = await page.evaluate(() => [window.innerWidth, window.innerHeight])
      assert.ok(
        box && box.x > 0 && box.y > 0 && box.x + box.width <= size[0] + 1 && box.y + box.height <= size[1] + 1
      )
      const brand = await page.locator('.brandHome img').boundingBox()
      if (process.platform === 'darwin') assert.ok(brand.x >= 66, 'Keep traffic lights unobscured')
      assert.equal(brand.width, brand.height, 'App icon must remain square')
      assert.ok(
        await page.locator('.brand').evaluate((bar) => {
          const label = bar.querySelector('.brandHome span')
          return label.scrollWidth <= label.clientWidth && bar.scrollWidth <= bar.clientWidth
        }),
        'Show a full wordmark or just the icon'
      )
    }
    await button('个人设置').waitFor()
    assert.equal(await page.locator('.account button').count(), 1)
    await theme('light')
    await button('新建个人会话').click()
    await page.locator('.startChat').waitFor()
    await check()
    await shot('welcome')
    assert.equal(requests.length, 0)
    await button('选择配置和模型').click()
    const option = (model) => page.locator('.modelOptions button[title="' + model + '"]')
    await option('codex-pro').waitFor()
    assert.equal(await page.locator('.modelOptions button[title]').count(), 3)
    await shot('models')
    await page.locator('.profileStrip button').filter({ hasText: 'other' }).click()
    await option('alternate-model').waitFor()
    assert.equal(await option('codex-pro').count(), 0)
    await page.locator('.profileStrip button').first().click()
    await option('codex-pro').waitFor()
    await button('重新读取本机配置').click()
    await page.waitForFunction(() => !document.querySelector('.pickerHeader button').disabled)
    assert.deepEqual(requests, ['main', 'alternate', 'main'])
    const lookup = page.getByLabel('搜索模型或输入模型 ID')
    await lookup.fill('pro')
    await lookup.press('ArrowDown')
    await page.keyboard.press('Enter')
    assert.match(await button('选择配置和模型').innerText(), /codex-pro/)
    await page.locator('.modelPopup').waitFor({ state: 'hidden' })
    console.log('Codex model list, profile isolation, refresh, search and keyboard selection passed')
    const thread = page.locator('.thread').filter({ hasText: '修复消息队列重复执行' }).first()
    if (!(await thread.isVisible())) await button('linku 的会话').click()
    await page.locator('.thread').filter({hasText:'补充会话同步测试'}).first().click()
    await verifyAnswerLink(app, page)
    await thread.click()
    await page.locator('.answerBlock').waitFor()
    await page.mouse.move(490, 65)
    await page.waitForFunction(() => CSS.highlights.get('code-keyword')?.size > 0)
    assert.equal(
      await page.locator('.answerBlock code').textContent(),
      answer.split('\n').slice(7, 10).join('\n')
    )
    await check()
    await shot('light')
    await theme('dark')
    await shot('dark')
    await button('输入选项').click()
    await page.locator('.miniMenu.extras').waitFor()
    await shot('actions')
    await page.keyboard.press('Escape')
    await page.locator('.miniMenu.extras').waitFor({ state: 'hidden' })
    await button('个人设置').click()
    const profile = page.locator('.accountPage')
    await profile.locator('.profileLabel').first().waitFor()
    await shot('profile')
    const openProfile = (name) => profile.getByRole('button', { name, exact: true }).first().click()
    await openProfile('导出')
    const nested = page.getByRole('dialog', { name: '导出加密备份' })
    await nested.waitFor()
    await nested.locator('[type="password"]').first().fill('temporary fixture')
    await page.keyboard.press('Escape')
    await nested.waitFor({ state: 'hidden' })
    await profile.waitFor()
    const backup = profile.getByRole('button', { name: '导出', exact: true })
    assert.ok(await backup.evaluate((el) => el.matches(':focus')))
    await openProfile('导出')
    assert.equal(await nested.locator('[type="password"]').first().inputValue(), '')
    await page.mouse.click(4, 54)
    await nested.waitFor({ state: 'hidden' })
    await profile.waitFor()
    await openProfile('导入')
    await page.getByRole('dialog', { name: '导入加密备份' }).waitFor()
    await button('取消').click()
    if (await profile.getByText('配置登录', { exact: true }).count()) {
      await openProfile('配置登录')
      const service = page.getByRole('dialog', { name: '配置登录服务' })
      await service.getByLabel('项目地址').fill('https://untrusted.invalid')
      await service.getByLabel('可发布密钥').fill('invalid')
      await button('检查并连接').click()
      await service.getByRole('alert').waitFor()
      await page.keyboard.press('Escape')
    }
    await page.keyboard.press('Escape')
    await profile.waitFor({ state: 'hidden' })
    const input = page.getByLabel('输入问题', { exact: true }).first()
    await input.fill('a quick test')
    await input.evaluate((el) => el.setSelectionRange(2, 7))
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+,' : 'Control+,')
    await page.getByLabel('启动时打开').waitFor()
    await page.locator('.settingsRail').waitFor()
    await shot('preferences')
    assert.equal(await page.evaluate(()=>typeof window.linkuUpdates?.send),'function')
    await button('软件更新').click()
    await button('查看发布页').waitFor()
    assert.equal((await page.evaluate(()=>window.linkuUpdates.send('state'))).current,version)
    await require('./update-controls.cjs')({app, page, theme, shot, version})
    await button('通用').click()
    await page.keyboard.press('Escape')
    await page.locator('dialog').first().waitFor({ state: 'hidden' })
    await page.waitForFunction(() => document.activeElement?.matches('textarea[aria-label="输入问题"]'))
    await page.keyboard.type('focus')
    assert.equal(await input.inputValue(), 'a focus test')
    await input.fill('')
    console.log('Keyboard focus, selection and direct typing after closing settings passed')
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(825, 650))
    await page.waitForTimeout(300)
    await check()
    await shot('compact')
    const overlay = page.locator('.railShade')
    await overlay.waitFor()
    await page.keyboard.press('Escape')
    await overlay.waitFor({ state: 'hidden' })
    await button('项目文件').click()
    await overlay.click({ position: { x: 4, y: 80 } })
    await overlay.waitFor({ state: 'hidden' })
    await button('输入选项').click()
    await button('导入本机会话').click()
    const history = page.getByRole('dialog', {name:'导入本机会话'})
    await history.locator('.historyItem').first().waitFor()
    assert.equal(await history.locator('.historyItem').count(),3)
    await shot('import')
    const query = history.getByLabel('搜索本机会话')
    await query.fill('不存在的关键字')
    await history.getByText('没有匹配的会话').waitFor()
    await query.fill('工作区切换')
    await query.press('ArrowDown')
    await page.keyboard.press('Enter')
    await history.waitFor({state:'hidden'})
    await page.getByText('来自本机的示例记录',{exact:true}).first().waitFor()
    await button('输入选项').click()
    await button('导入本机会话').click()
    await history.getByText('已关联',{exact:true}).waitFor()
    await history.getByLabel('搜索本机会话').fill('工作区切换')
    await history.getByRole('button',{name:'打开已有会话'}).click()
    await history.waitFor({state:'hidden'})
    assert.equal(await page.locator('.thread').filter({hasText:'梳理工作区切换逻辑'}).count(),1)
    await button('输入选项').click()
    await button('导入本机会话').click()
    await history.getByRole('button',{name:'全部',exact:true}).click()
    const findAll=history.getByLabel('搜索全部本机会话')
    await history.getByText('共 4 条',{exact:true}).waitFor()
    assert.equal(await history.locator('.indexedRow').count(),4)
    await findAll.fill('DSH')
    assert.equal(await history.locator('.indexedRow').count(),1)
    await findAll.fill('')
    await button('全选未导入').click()
    assert.equal(await history.locator('.indexedRow[aria-pressed=true]').count(),3)
    const margins = await history.locator('.segments button').evaluateAll(items =>
      items.map(button => {
        const range = document.createRange()
        range.selectNodeContents(button)
        const content = range.getBoundingClientRect()
        const rect = button.getBoundingClientRect()
        return Math.min(content.left - rect.left, rect.right - content.right)
      }))
    assert.equal(margins.length, 4)
    assert(Math.min(...margins) >= 5, 'source tabs must fit their contents: '+margins)
    await shot('library')
    await history.getByRole('button',{name:'导入副本',exact:true}).click()
    await history.getByText('已导入 3 / 3 条',{exact:true}).waitFor()
    assert.equal(await history.getByText('已复制',{exact:true}).count(),3)
    await history.getByRole('button',{name:'刷新本机会话'}).click()
    await history.getByText('共 4 条',{exact:true}).waitFor()
    assert.equal(await button('全选未导入').isEnabled(),false)
    await page.keyboard.press('Escape')
    await history.waitFor({state:'hidden'})
    console.log('Native history picker, keyboard import, cross-engine batch import and deduplication passed')
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1180, 800))
    const headers = page.locator('.projectTree .folderName')
    await headers.first().waitFor()
    const order = async (names) => {
      await page.waitForFunction(expected =>
        Array.from(document.querySelectorAll('.projectTree .folderName'), el=>el.textContent.trim()).join('|') === expected,
        names.join('|'))
    }
    await order(samples)
    assert.equal(await button('打开文件夹').count(), 0)
    await page.locator('.projectTree .label').getByRole('button',{name:'添加项目'}).waitFor()
    await headers.last().click({button:'right'})
    await page.getByRole('menuitem',{name:'移到顶部'}).click()
    await order([samples[2],samples[0],samples[1]])
    await headers.first().press('Alt+ArrowDown')
    await order([samples[0],samples[2],samples[1]])
    await headers.last().dragTo(headers.nth(1), {targetPosition:{x:56,y:4}})
    await order(samples)
    await headers.nth(1).click({button:'right'})
    await page.getByRole('menuitem',{name:'移到顶部'}).waitFor()
    await shot('project-order')
    await page.keyboard.press('Escape')
    await page.getByRole('menu').waitFor({state:'hidden'})
    await order(samples)
    console.log('Add-project location, mouse reorder, keyboard reorder and native drag-and-drop passed')
    // Stub only the OS chooser. The renderer, host, index worker and reload
    // operate on the same isolated data as an installed build.
    const projectDir = path.join(root, 'order-service')
    fs.mkdirSync(projectDir)
    const seed = (text) => {
      const id = require('node:crypto').randomUUID()
      const lines = [
        {type:'session_meta',payload:{id,cwd:projectDir}},
        {type:'response_item',payload:{role:'user',type:'message',content:text}},
        {type:'response_item',payload:{role:'assistant',type:'message',content:'本机项目中的会话'}},
      ]
      fs.writeFileSync(path.join(sessions,'rollout-project-'+id+'.jsonl'),lines.map(x=>JSON.stringify(x)).join('\n')+'\n')
    }
    seed('核对委托状态')
    await app.evaluate(({dialog},dir)=>{
      dialog.showOpenDialog = async () => ({ canceled:false, filePaths:[dir] })
    },projectDir)
    await button('添加项目').click()
    await order([...samples,'order-service'])
    const added = page.locator('.projectGroup').last()
    await added.getByText('核对委托状态',{exact:true}).waitFor()
    seed('检查撤单回报')
    const plusCenters = await page.locator('.projectTree > .label > .icon, .projectHeading > .icon:last-child, .recentThreads > .label > .icon').evaluateAll(items =>
      items.map(item => {const r=item.getBoundingClientRect(); return r.left + r.width/2}))
    assert.ok(plusCenters.length >= 5 && Math.max(...plusCenters) - Math.min(...plusCenters) < 1,'Project plus alignment')
    await added.locator('.folderFold').click()
    assert.equal(await added.locator('.historyRow').count(),0)
    const more = added.locator('.projectOptions')
    await more.click()
    await more.click()
    await page.getByRole('menu').waitFor({state:'hidden'})
    await headers.last().click({button:'right'})
    await page.getByRole('menuitem',{name:'同步本机会话'}).click()
    await added.getByText('检查撤单回报',{exact:true}).waitFor()
    assert.equal(await added.locator('.historyRow').count(),2)
    await shot('project-sync')
    console.log('Folder picker, background native import, project menu toggle and re-sync passed')
    assert.deepEqual(errors, [])
    console.log('Native desktop appearance passed', process.platform, process.arch, info)
  } finally {
    await app.close()
  }
}
const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'bullbear-check-appearance-')))
const requests = []
const provider = http.createServer((req, res) => {
  const token = req.headers.authorization
  const alt = token === 'Bearer alternate-fixture'
  if (req.url !== '/v1/models' || (token !== 'Bearer demo-local-fixture' && !alt)) {
    res.writeHead(403).end()
    return
  }
  requests.push(alt ? 'alternate' : 'main')
  const models = alt ? ['other-base', 'alternate-model'] : ['codex-sol', 'codex-pro', 'codex-mini']
  res.setHeader('Content-Type', 'application/json')
  res.end(JSON.stringify({ data: models.map((id) => ({ id })) }))
})
require('../build/host/loopback').listenLocal(provider)
  .then(() => verify(root, provider, requests))
  .finally(() => provider.close())
  .catch((err) => {
    console.error(err)
    process.exitCode = 1
  })
  .finally(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }))
