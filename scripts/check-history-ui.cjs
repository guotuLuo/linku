// Run after npm run build. Use generated native sessions, isolated homes and a runner that never sends.
require('../tests/isolated-homes.cjs')
const { chromium } = require('playwright-core')
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { zstdCompressSync } = require('node:zlib')
const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'linku-scroll-')))
const project = path.join(root, '分页测试项目')
fs.mkdirSync(project)
process.env.CODEX_HOME = path.join(root, 'codex')
process.env.DSH_HOME = path.join(root, 'dsh')
const { start } = require('../build/host/server')
const line = (v) => JSON.stringify(v) + '\n'
function fixture(engine) {
  const id = randomUUID(),
    codex = engine === 'Codex'
  const directory = path.join(
    codex ? process.env.CODEX_HOME : process.env.DSH_HOME,
    'sessions',
    codex ? '2027' : id
  )
  fs.mkdirSync(directory, { recursive: true })
  const file = path.join(directory, codex ? 'rollout-2027-' + id + '.jsonl' : 'session.v4.jsonl.zstd')
  let page = line(
    codex ? { type: 'session_meta', payload: { id, cwd: project } } : { type: 'session', id, cwd: project }
  )
  const role = (role, content, phase) =>
    line(
      codex
        ? { type: 'response_item', payload: { role, type: 'message', content, phase } }
        : { type: role + '/message', data: { message: { content } } }
    )
  function pair(i) {
    return (
      role('user', engine + ' 问题 ' + i) +
      (i === 112 && codex ? role('assistant', '处理中', 'commentary') : '') +
      role('assistant', '测试回复 ' + i + ' ✅')
    )
  }
  for (let i = 1; i <= 235; i++) {
    page += pair(i)
    if (i === 12)
      page += line({
        type: 'response_item',
        payload: { type: 'function_call_output', output: 'ignore this\n'.repeat(110000) },
      })
  }
  const bytes = (text) => (codex ? text : zstdCompressSync(Buffer.from(text)))
  fs.writeFileSync(file, bytes(page))
  return () => fs.appendFileSync(file, bytes(pair(236)))
}

async function check() {
  const fixtures = { Codex: fixture('Codex'), DSH: fixture('DSH') }
  let browser,
    host,
    calls = 0
  try {
    host = await start({
      dir: path.join(root, 'store'),
      environment: {},
      installed: { Codex: true, DSH: true, OpenCode: false },
      chooseDirectory: async () => project,
      runner: async () => {
        calls++
        throw Error('unexpected submission')
      },
    })
    const own = async (name, data = {}) => {
      const r = await fetch(host.origin + '/api/' + name, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer ' + host.url.split('#key=')[1],
        },
        body: JSON.stringify(data),
      })
      assert.ok(r.ok)
      return r.json()
    }
    await own('add-project')
    for (let n = 0; n < 150; n++) {
      const data = await own('state')
      if (data.threads.filter((t) => t.nativeImport).length === 2) break
      await new Promise((r) => setTimeout(r, 50))
    }
    const imported = (await own('state')).threads.filter((t) => t.nativeImport)
    assert.deepEqual(
      imported.map((t) => t.pairs.length),
      [235, 235]
    )
    browser = await chromium.launch({
      executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
      headless: true,
      chromiumSandbox: true,
    })
    const page = await browser.newPage({ viewport: { width: 1280, height: 820 }, reducedMotion: 'reduce' })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.setDefaultTimeout(9000)
    const click = async (title) => page.getByRole('button', { name: title, exact: true }).first().click()
    const turn = (i) => page.locator('.exchange[data-turn="' + (i - 1) + '"]')
    await page.goto(host.url)
    await page.getByLabel('输入问题', { exact: true }).first().waitFor()
    if (!(await page.locator('.projectGroup .thread').count())) await click('分页测试项目 的会话')
    for (const engine of Object.keys(fixtures)) {
      await page
        .locator('.projectGroup .thread')
        .filter({ hasText: engine + ' 问题 1' })
        .first()
        .click()
      await turn(235).waitFor()
      assert.ok((await turn(235).textContent()).includes(engine + ' 问题 235'))
      assert.ok((await page.locator('.exchange').count()) < 35)
      await page.locator('.dialogue').evaluate((el) => {
        el.scrollTop = 0
      })
      await turn(216).waitFor()
      await click('消息大纲')
      const outline = page.locator('.outlineNav .pickList button')
      assert.equal(await outline.count(), 235)
      await outline.nth(111).click()
      await turn(112).getByText('测试回复 112 ✅').waitFor()
      if (engine === 'Codex') {
        await turn(112).locator('summary').click()
        await turn(112).getByText('处理中').waitFor()
      }
      await click('消息大纲')
      await outline.first().click()
      await turn(1).waitFor()
      await page.waitForFunction(
        () => document.querySelector('.exchange[data-turn="0"]')?.getBoundingClientRect().top < 250
      )
      await page
        .locator('.projectGroup .thread')
        .filter({ hasText: engine + ' 问题 1' })
        .first()
        .click({ button: 'right' })
      await page.getByRole('menuitem', { name: '会话详情', exact: true }).click()
      await page.getByText('会话目录 · 235', { exact: true }).waitFor()
      fixtures[engine]()
      await click('同步本机记录')
      await page.getByText('会话目录 · 236', { exact: true }).waitFor()
      await click('同步本机记录')
      await page.getByText('已是最新', { exact: true }).waitFor()
      await click('关闭详情')
      await click('消息大纲')
      assert.equal(await outline.count(), 236)
      await outline.last().click()
      await turn(236).getByText('测试回复 236 ✅').waitFor()
      console.log(
        engine,
        'history: opening, lazy scroll, first/middle/last navigation, details, refresh and repeated sync passed'
      )
    }
    assert.deepEqual(errors, [])
    assert.equal(calls, 0)
  } finally {
    await browser?.close()
    host?.close()
    assert.equal(path.dirname(root), fs.realpathSync.native(os.tmpdir()))
    assert.match(path.basename(root), /^linku-scroll-[a-z0-9]{6}$/i)
    await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 5 })
  }
}
check().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
