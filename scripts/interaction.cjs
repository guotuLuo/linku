// Run after npm run build. All messages, projects and agent responses stay in a disposable fixture.
require('../tests/isolated-homes.cjs')
const { chromium } = require('playwright-core')
const assert = require('node:assert/strict')
const { start } = require('../build/host/server')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'linku-keys-')))
async function main() {
  const projectName = 'Demo-workspace-with-a-long-project-name'
  const project = path.join(root, projectName)
  fs.mkdirSync(path.join(project, 'src'), { recursive: true })
  for (const name of ['index.ts', 'types.ts'])
    fs.writeFileSync(path.join(project, 'src', name), 'export const example = true')
  fs.writeFileSync(path.join(project, 'README.md'), '# Example')
  const state = path.join(root, 'store')
  let calls = 0
  const host = await start({
    dir: state,
    environment: {},
    chooseDirectory: async () => project,
    installed: { Codex: true, OpenCode: true, DSH: true },
    runner: async () => {
      calls++
      return '项目结构已经整理完成。\n\n- 入口文件是 \x60src/index.ts\x60\n- 类型定义在 \x60src/types.ts\x60'
    },
    makeCatalog: () => ({
      list: async (engine) => [
        {
          id: 'default',
          label: '本机 ' + engine,
          native: true,
          base: 'codex-local',
          models: [
            { id: 'codex-local', efforts: ['low', 'medium', 'high'], fast: true },
            { id: 'codex-pro', efforts: ['high', 'xhigh'] },
          ],
        },
      ],
      select: async (name, id = 'default', model = '', serviceTier) => ({
        id,
        label: name,
        model,
        base: 'codex-local',
        serviceTier,
      }),
    }),
  })
  async function own(name, body = {}) {
    const res = await fetch(host.origin + '/api/' + name, {
      method: 'POST',
      headers: { authorization: 'Bearer ' + host.url.split('#key=')[1], 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    if (!res.ok) throw Error(name + ' ' + res.status)
    return res.json()
  }
  let browser, page
  const shot = async (name) => {
    if (process.env.LINKU_SCREENSHOTS)
      await page.screenshot({ path: path.join(process.env.LINKU_SCREENSHOTS, 'keys-' + name + '.png') })
  }
  try {
    const { id: projectId } = await own('add-project')
    const first = await own('private', { projectId, question: '梳理项目结构', engine: 'Codex' })
    await own('private', { id: first.id, projectId, question: '下一步做什么', engine: 'Codex' })
    await own('private', { projectId, question: '整理发布说明', engine: 'DSH' })
    await own('private', { question: '本地测试', engine: 'OpenCode' })
    browser = await chromium.launch({
      executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
      headless: true,
      chromiumSandbox: true,
    })
    page = await browser.newPage({ viewport: { width: 1220, height: 800 }, reducedMotion: 'reduce' })
    page.setDefaultTimeout(5500)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    const by = (name) => page.getByRole('button', { name, exact: true }).first()
    const label = (name) => page.getByLabel(name, { exact: true }).first()
    const shown = (selector) => page.locator(selector).first().waitFor()
    const gone = (selector) => page.locator(selector).first().waitFor({ state: 'hidden' })
    const key = (k) => page.keyboard.press(k)
    const focused = async (selector) => page.waitForFunction((s) => document.activeElement.matches(s), selector)
    const ask = label('输入问题')
    await page.goto(host.url)
    await ask.waitFor()
    if (!(await page.locator('.projectGroup .thread').count())) await by(projectName + ' 的会话').click()
    await page.locator('.projectGroup .thread').filter({ hasText: '梳理项目结构' }).first().click()
    await shown('.exchange')
    await ask.focus()
    await key('ArrowUp')
    assert.equal(await ask.inputValue(), '下一步做什么')
    await key('ArrowUp')
    assert.equal(await ask.inputValue(), '梳理项目结构')
    await key('ArrowDown')
    assert.equal(await ask.inputValue(), '下一步做什么')
    await page.waitForTimeout(850)
    assert.ok(!Object.values((await own('state')).drafts || {}).includes('下一步做什么'))
    await key('Escape')
    assert.equal(await ask.inputValue(), '')
    await ask.fill('输入中\n不能覆盖')
    await key('ArrowUp')
    assert.equal(await ask.inputValue(), '输入中\n不能覆盖')
    await ask.fill('')
    await key('ArrowUp')
    await key('ArrowDown')
    assert.equal(await ask.inputValue(), '')
    await by('输入选项').click()
    await shown('.miniMenu.extras')
    await shot('light')
    await ask.click()
    await gone('.miniMenu.extras')
    await by('输入选项').focus()
    await key('ArrowDown')
    await focused('.miniMenu button')
    await key('End')
    await key('ArrowDown')
    await focused('.miniMenu button:first-of-type')
    await key('Escape')
    await gone('.miniMenu')
    await focused('button[aria-label="输入选项"]')
    await ask.fill('@')
    await shown('.mentionList button')
    await key('ArrowDown')
    const suggestion = await page.locator('.mentionList [aria-pressed=true]').first().innerText()
    await key('Enter')
    assert.equal((await ask.inputValue()).trim(), '@' + suggestion.trim())
    await ask.fill('/')
    await shown('.cmdList')
    await page.mouse.click(580, 460)
    await gone('.cmdList')
    await ask.fill('')
    await by('选择配置和模型').click()
    await shown('.modelOptions button')
    await key('ArrowDown')
    await focused('.modelOptions button')
    await key('End')
    await shot('model')
    await key('Enter')
    await gone('.modelPopup')
    assert.match(await by('选择配置和模型').innerText(), /codex-pro/)
    await by('推理强度').click()
    await key('ArrowDown')
    await focused('.levelMenu button')
    await key('Escape')
    await gone('.levelMenu')
    const row = page.locator('.navbody .thread[aria-current=page]')
    await row.focus()
    await key('ArrowLeft')
    await focused('.folderName')
    await key('ArrowLeft')
    await gone('.projectGroup .thread')
    await key('ArrowRight')
    await key('ArrowDown')
    await focused('.projectGroup .thread')
    await key('Enter')
    await shown('.thread.selected:has-text("整理发布说明")')
    await key('Alt+ArrowDown')
    await shown('.thread.selected:has-text("梳理项目结构")')
    const projects = by('项目')
    await projects.click()
    await gone('.projectTree .thread')
    await projects.evaluate((el) => {
      el.addEventListener('click', () => el.setAttribute('data-unexpected-activation', 'true'), { once: true })
    })
    await key('Control+k')
    await label('搜索关键词').fill('梳理项目结构')
    await label('搜索关键词').press('Enter')
    await gone('dialog[open]')
    await shown('.projectTree .thread.selected:has-text("梳理项目结构")')
    assert.equal(await projects.getAttribute('data-unexpected-activation'), null)
    await by('个人设置').focus()
    await key('Enter')
    await label('搜索设置').focus()
    await key('ArrowDown')
    await focused('.settingsRail nav button')
    await key('End')
    await focused('.settingsRail nav div:last-child button')
    await key('Escape')
    await gone('dialog[open]')
    await focused('.accountHome')
    await by('输入选项').click()
    await by('常用提示词').click()
    await shown('dialog[open]')
    await page.mouse.click(7, 10)
    await gone('dialog[open]')
    await by('输入选项').click()
    await by('本机终端').click()
    await label('本机命令').fill('echo local-test')
    await key('Enter')
    await page.waitForFunction(() => document.querySelector('input[aria-label="本机命令"]')?.value === '')
    await key('ArrowUp')
    assert.equal(await label('本机命令').inputValue(), 'echo local-test')
    await key('ArrowDown')
    assert.equal(await label('本机命令').inputValue(), '')
    await by('关闭终端').click()
    await key('Escape')
    await gone('dialog[open]')
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.waitForTimeout(300)
    await by('选择引擎').click()
    await shown('.agentMenu')
    await shot('dark')
    await key('ArrowDown')
    await focused('.agentMenu button')
    await key('Escape')
    await gone('.agentMenu')
    await page.locator('.inputActions > .expand').last().click()
    await focused('textarea[aria-label="输入问题"]')
    // Measure the visible moving layer without sleeping through the transition.
    // Changing three times inside the animation must keep one selectable target.
    const modes = page.locator('.taskMode')
    const checkMotion = async (enabled) =>
      modes.evaluate(async (root, enabled) => {
        const buttons = [...root.querySelectorAll(':scope > button[aria-pressed]')]
        const layout = () => buttons.map((b) => b.getBoundingClientRect().left)
        const original = layout()
        const delta = []
        const moves = []
        for (const index of [2, 0, 1, 0]) {
          buttons[index].click()
          await Promise.resolve()
          const active = buttons.filter((b) => b.getAttribute('aria-pressed') === 'true')
          if (active.length !== 1 || active[0] !== buttons[index]) throw Error('Selection delayed or lost')
          const slides = root
            .getAnimations({ subtree: true })
            .filter((a) => a.effect?.pseudoElement === '::before')
          const motion = slides[0]
          if (slides.length !== Number(enabled)) throw Error('Unexpected moving highlights: ' + slides.length)
          const after = layout()
          delta.push(...original.map((x, i) => Math.abs(x - after[i])))
          if (motion) {
            const item = active[0]
            const visualLeft = () => {
              const transform = getComputedStyle(item, '::before').transform
              return item.getBoundingClientRect().left + (transform === 'none' ? 0 : new DOMMatrix(transform).e)
            }
            const from = visualLeft()
            motion.currentTime = motion.effect.getTiming().duration * 0.24
            const middle = visualLeft()
            moves.push({ from, middle, to: after[index] })
          }
        }
        return { delta: Math.max(...delta), moves }
      }, enabled)
    for (const width of [1220, 735, 375, 320]) {
      await page.setViewportSize({ width, height: 800 })
      await by('只读').click()
      assert.equal((await checkMotion(false)).delta, 0, 'Controls moved at width ' + width)
      const rect = await modes.boundingBox()
      assert.ok(rect.x >= 0 && rect.x + rect.width <= width)
    }
    await page.setViewportSize({ width: 1220, height: 800 })
    await by('只读').click()
    await page.emulateMedia({ reducedMotion: 'no-preference', colorScheme: 'light' })
    await page.evaluate(() => document.fonts.ready)
    const measured = await checkMotion(true)
    assert.equal(measured.delta, 0)
    assert.ok(Math.abs(measured.moves[0].from - measured.moves[0].to) > 15)
    assert.ok(
      measured.moves.every(
        (m, i) =>
          Math.abs(m.middle - m.to) < Math.abs(m.from - m.to) &&
          (!i || Math.abs(m.from - measured.moves[i - 1].middle) < 1)
      ),
      JSON.stringify(measured)
    )
    await shot('sliding')
    await by('切换编辑权限').focus()
    await key('ArrowDown')
    await focused('.scopePicker button')
    await key('Escape')
    await focused('.scopeLabel')
    await by('计划').click()
    await by('编码').click()
    await page.waitForTimeout(240)
    await shot('mode')
    await by('个人设置').click()
    await shown('.settingsRail [aria-current=page][aria-label="个人资料与同步"]')
    assert.equal(await page.locator('.account button').count(), 1)
    await by('深色').click()
    await shown('html[data-theme=dark]')
    await page.waitForTimeout(250)
    await shot('me')
    await by('通用').click()
    await shown('.settingsInner [role=switch]')
    assert.equal(await page.getByLabel('显示名称').count(), 0)
    await page.keyboard.press('Escape')
    await gone('dialog[open]')
    await focused('.accountHome')
    // activeElement alone also passes when Chromium has lost the caret.
    const draft = await ask.inputValue()
    await ask.fill('请修改这里的内容')
    await ask.evaluate((el) => el.setSelectionRange(3, 5))
    for (let i = 0; i < 2; i++) {
      await page.keyboard.press('Control+,')
      await shown('.settingsRail [aria-current=page][aria-label="通用"]')
      await page.keyboard.press('Escape')
      await gone('dialog[open]')
      await focused('textarea[aria-label="输入问题"]')
      assert.deepEqual(await ask.evaluate((el) => [el.selectionStart, el.selectionEnd]), [3, 5])
    }
    await page.keyboard.insertText('选中')
    assert.equal(await ask.inputValue(), '请修改选中的内容')
    await ask.fill(draft)
    await page.emulateMedia({ forcedColors: 'active' })
    await by('只读').click()
    const forced = await modes.evaluate((node) => ({
      outline: getComputedStyle(node.querySelector('[aria-pressed=true]')).outlineStyle,
      sliding: node.getAnimations({ subtree: true }).some((a) => a.effect?.pseudoElement === '::before'),
    }))
    assert.equal(forced.sliding, false)
    assert.notEqual(forced.outline, 'none')
    console.log('Rapid selection, stable mode positions, reduced motion, scope focus and unified profile OK')
    assert.deepEqual(errors, [])
    assert.equal(calls, 4)
    console.log('Menus, sidebar, transient history, terminal, dialogs and keyboard checks passed')
  } catch (error) {
    if (page) await shot('error').catch(() => {})
    throw error
  } finally {
    await browser?.close()
    host.close()
  }
}
main()
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
  .finally(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 8 }))
