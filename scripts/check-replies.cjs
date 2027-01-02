// Isolated transcripts. Never read real profiles or launch a browser for a model link.
require('../tests/isolated-homes.cjs')
const { chromium } = require('playwright-core')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { seed } = require('../build/host/data')
const { start } = require('../build/host/server')

const release = [
  '**linku 已正式发布。** [查看 GitHub Release](https://github.com/guotuLuo/linku/releases/tag/v1.8.3)',
  '',
  '### 这次完成的修改',
  '',
  '- **会话同步**　补齐旧记录，保留会话名称和草稿。',
  '- **手机排队**　支持排队、调序、编辑和引导。',
  '- **启动体验**　电脑和手机使用相同的启动动画。',
  '',
  '### 实际验证结果',
  '',
  '用同一份原始记录核对了同步前后的消息。',
  '',
  '| 验证项 | 结果 |',
  '| --- | --- |',
  '| 收到的任务 | 48 条 |',
  '| 处理成功的任务 | **48 条** |',
  '| 内容核对 | 与原始记录一致 |',
  '| 重复消息 | 0 条 |',
  '| 自动化测试 | 全部通过 |',
  '| Mac 和 iPhone 模拟器 | 通过 |',
  '',
  '重新打开会话后，原有的标题和草稿仍然保留。详情见[更新说明](https://github.com/guotuLuo/linku/releases#notes)。',
  '',
  '### 下载与升级',
  '',
  '[Windows](https://example.org/a?os=win&lang=zh) · [Mac Apple Silicon](https://example.org/demo_(mac).dmg) · [iPhone Xcode 工程](https://example.org/mobile.zip)',
].join('\n')

const checks = [
  '## 参考资料',
  '',
  '查看[说明 **和示例**](https://example.org/中文?q=1&lang=zh#part "标题")。',
  '官网：https://example.org/path?lang=cn。然后继续阅读。另见https://example.org/first，https://example.org/second。',
  '<https://example.org/angle> 和 [文档][doc]',
  '',
  '[doc]: https://example.org/ref',
  '',
  '[本地](file:///example) [插件](other:open) [脚本](javascript:void(0))',
  '[凭证](https://user:pw@example.org/demo) [相对](/danger) [共享](//example.org/share)',
  '![图片](https://example.org/test.png) <img src="https://example.org/tracker" />',
  '',
  '> 参考 \x60https://example.org/code\x60',
  '',
  '~~~markdown',
  '[代码](https://example.org/ignore)',
  '| 甲 | 乙 |',
  '| -- | -- |',
  '~~~',
  '',
  '| 左列 | 居中 | 金额 |',
  '| :-- | :--: | --: |',
  '| **总计** | [资源](https://example.org/info) | -82.44 |',
  '| a\\|b | \x60test\x60 | 10 |',
  '',
  '| 日期 | 金额 | 收入 | 账户类别 | 附属市场 | 流水号 | 备注 | 原因 | 详情 |',
  '|---|---|---|---|---|---|---|---|---|',
  '| 01-01 | +100 | +34 | 本地 | 其他 | 123 | 示例 | 完成 | ' + 'A'.repeat(250) + ' |',
].join('\n')

async function verify() {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'linku-prose-')))
  const state = seed()
  const dir = process.env.LINKU_SCREENSHOTS
  if (dir) fs.mkdirSync(dir, { recursive: true })
  let host,
    browser,
    submissions = 0
  try {
    for (const [i, engine] of ['Codex', 'DSH', 'OpenCode'].entries()) {
      const at = Date.now() - i * 1000
      state.threads.push({
        id: 'row-' + i,
        engine,
        title: engine + ' 对话示例',
        at,
        pairs: [
          {
            q: '查看运行结果',
            a: i === 1 ? checks : release,
            at,
            status: 'done',
            imported: !i,
            updates: !i ? ['[进度详情](https://example.org/progress)'] : undefined,
          },
        ],
      })
    }
    fs.writeFileSync(path.join(root, 'workspace.json'), JSON.stringify(state))
    host = await start({
      dir: root,
      environment: {},
      installed: { Codex: true, DSH: true, OpenCode: true },
      runner: async () => {
        submissions++
        throw Error('unexpected submission')
      },
    })
    browser = await chromium.launch({
      executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
      headless: true,
      chromiumSandbox: true,
    })
    const page = await browser.newPage({ viewport: { width: 1380, height: 1280 }, reducedMotion: 'reduce' })
    const errors = [],
      external = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.setDefaultTimeout(6500)
    await page.context().route('**/*', (r) => {
      if (
        r
          .request()
          .url()
          .startsWith(host.origin + '/')
      )
        return r.continue()
      external.push(r.request().url())
      return r.abort()
    })
    const response = await page.goto(host.url)
    assert.equal(response.headers()['x-dns-prefetch-control'], 'off')
    await page.evaluate(() => {
      window.copies = []
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText: async (t) => window.copies.push(t) },
      })
    })
    const result = page.locator('.answerLine > .prose')
    const link = result.getByRole('link', { name: '查看 GitHub Release' })
    const copies = () => page.evaluate(() => window.copies)
    const open = async (engine) => {
      await page
        .locator('.thread')
        .filter({ hasText: engine + ' 对话示例' })
        .first()
        .click()
      await result.waitFor()
    }
    const fits = async () => {
      assert.equal(
        await result.evaluate(
          (el) =>
            el.scrollWidth <= el.clientWidth + 1 &&
            el.closest('.dialogue').scrollWidth <= el.closest('.dialogue').clientWidth + 1
        ),
        true
      )
    }
    await open('Codex')
    await link.waitFor()
    assert.equal(await link.getAttribute('href'), 'https://github.com/guotuLuo/linku/releases/tag/v1.8.3')
    assert.equal(await link.getAttribute('target'), '_blank')
    assert.match(await link.getAttribute('rel'), /noopener noreferrer/)
    assert.equal(await result.getByRole('link').count(), 5)
    assert.equal(
      await result.getByRole('link', { name: 'Mac Apple Silicon' }).getAttribute('href'),
      'https://example.org/demo_(mac).dmg'
    )
    assert.equal(
      await result.getByRole('link', { name: 'Windows' }).getAttribute('href'),
      'https://example.org/a?os=win&lang=zh'
    )
    assert.doesNotMatch(await result.innerText(), /https?:|\]\(/)
    await page.evaluate(() => document.fonts.ready.then(() => true))
    const save = async (name) => {
      if (dir) await result.screenshot({ path: path.join(dir, name + '.png'), animations: 'disabled' })
    }
    for (const theme of ['light', 'dark']) {
      await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme)
      await fits()
      assert.ok(
        await result.evaluate((el) => {
          const table = el.querySelector('table').getBoundingClientRect()
          const after = el.querySelector('.answerTable').nextElementSibling.getBoundingClientRect()
          return table.width >= el.clientWidth - 3 && after.top - table.bottom >= 12
        })
      )
      await save('reply-' + theme)
    }
    await result.getByRole('button', { name: '复制表格' }).click()
    assert.ok(
      (await copies())[0].startsWith('验证项\t结果\n收到的任务\t48 条\n处理成功的任务\t48 条')
    )
    await page.getByRole('button', { name: '复制回复', exact: true }).click()
    assert.equal((await copies())[1], release)
    await page.locator('.nativeUpdates summary').click()
    await page.getByRole('link', { name: '进度详情' }).waitFor()
    await page.locator('.nativeUpdates summary').click()
    await page.setViewportSize({ width: 390, height: 1150 })
    await fits()
    assert.equal(
      await result.locator('.answerTable').evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      true
    )
    await save('reply-narrow')
    await page.setViewportSize({ width: 1380, height: 1280 })
    await open('OpenCode')
    await link.waitFor()
    await open('DSH')
    await result.locator('table').nth(1).waitFor()
    const links = await result.locator('a').evaluateAll((list) => list.map((a) => a.href))
    assert.deepEqual(links, [
      'https://example.org/%E4%B8%AD%E6%96%87?q=1&lang=zh#part',
      'https://example.org/path?lang=cn',
      'https://example.org/first',
      'https://example.org/second',
      'https://example.org/angle',
      'https://example.org/ref',
      'https://example.org/info',
    ])
    assert.match(await result.innerText(), /。然后继续阅读。/)
    assert.equal(await result.locator('img,iframe,script,pre a,code a').count(), 0)
    assert.match(await result.locator('.answerBlock').innerText(), /\[代码\]/)
    assert.deepEqual(
      await result
        .locator('table')
        .first()
        .locator('th')
        .evaluateAll((cells) => cells.map((c) => getComputedStyle(c).textAlign)),
      ['start', 'center', 'right']
    )
    await result.getByRole('button', { name: '复制表格' }).first().click()
    assert.equal((await copies()).at(-1), '左列\t居中\t金额\n总计\t资源\t-82.44\na|b\ttest\t10')
    await page.setViewportSize({ width: 390, height: 1230 })
    await fits()
    assert.ok(
      await result
        .locator('.answerTable')
        .last()
        .evaluate((el) => {
          el.scrollLeft = 80
          return el.scrollLeft > 0
        })
    )
    assert.ok(
      await result
        .locator('.answerTable')
        .last()
        .evaluate((el) => el.clientHeight < 390)
    )
    await save('reply-edge')
    assert.equal(submissions, 0)
    assert.deepEqual(external, [])
    assert.deepEqual(errors, [])
    console.log(
      'Replies: light/dark, 3 engines, links, imports, native updates, copy, alignment and narrow tables OK'
    )
  } finally {
    await browser?.close()
    host?.close()
    assert.equal(path.dirname(root), fs.realpathSync.native(os.tmpdir()))
    assert.match(path.basename(root), /^linku-prose-[a-z0-9]{6}$/i)
    await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 4 })
  }
}
verify().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
