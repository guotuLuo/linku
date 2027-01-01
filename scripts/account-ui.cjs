// Exercise the account UI with a temporary keyring, a real loopback OAuth
// callback and an in-memory identity / storage provider. No remote account.
const { chromium } = require('playwright-core')
const assert = require('node:assert/strict')
const path = require('node:path')
const os = require('node:os')
const fs = require('node:fs')
const { start } = require('../build/host/server')
const { cloudMock, origin, publishable, vault } = require('../tests/account-fixture.cjs')

async function main() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'linku-personal-'))
  const file = path.join(dir, 'profile.linku')
  const profile = path.join(dir, 'fixture-profile')
  fs.mkdirSync(profile)
  fs.writeFileSync(path.join(profile, 'config.toml'), 'model = "fixture"')
  const { account, traffic } = cloudMock()
  const host = await start({
    dir,
    vault,
    desktopAccount: { ...account, choose: async () => file },
    chooseDirectory: async () => profile,
    installed: { DSH: null, OpenCode: null, Codex: null },
  })
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    chromiumSandbox: true,
  })
  const page = await browser.newPage({ viewport: { width: 1150, height: 780 }, reducedMotion: 'reduce' })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(6500)
  const button = (name) => page.getByRole('button', { name, exact: true }).first()
  const click = (name) => button(name).click()
  const settings = page.locator('.accountPage')
  const secret = 'example profile passphrase'
  const modal = page.locator('dialog[open]:not(.settingsDialog)')
  const label = (name) => page.getByLabel(name, { exact: true }).first()
  const edit = async (name) => {
    await label('显示名称').fill(name)
    await settings.locator('.prefName button').click()
    await settings.locator('.prefName button').waitFor({ state: 'hidden' })
    await settings.locator('.profileIdentity strong').filter({ hasText: name }).waitFor()
  }
  const ready = () => modal.waitFor({ state: 'hidden' })
  const submit = () => modal.locator('button[type=submit]').click()
  const protect = async () => {
    await modal.getByLabel('备份密码', { exact: true }).fill(secret)
    await modal.getByLabel('再次输入', { exact: true }).fill(secret)
    await submit()
    await ready()
  }
  const shot = async (name) => {
    if (process.env.LINKU_SCREENSHOTS)
      await page.screenshot({ path: path.join(process.env.LINKU_SCREENSHOTS, 'profile-' + name + '.png') })
  }
  try {
    await page.goto(host.url)
    await click('个人设置')
    await edit('示例用户')
    await click('导出')
    await modal.getByLabel('备份密码', { exact: true }).focus()
    await page.keyboard.press('Escape')
    await ready()
    const backup = settings.getByRole('button', { name: '导出', exact: true })
    assert.ok(await backup.evaluate((el) => el.matches(':focus')))
    await click('导出')
    await modal.getByLabel('备份密码', { exact: true }).fill(secret)
    await modal.getByLabel('再次输入', { exact: true }).fill('deliberately different')
    await submit()
    await modal.getByRole('alert').waitFor()
    assert.equal(fs.existsSync(file), false)
    await protect()
    assert.ok(fs.readFileSync(file, 'utf8').startsWith('linku-profile-v1.'))
    await edit('保留本机')
    await click('导入')
    await modal.getByLabel('备份密码', { exact: true }).fill('wrong passphrase')
    await submit()
    await modal.getByRole('alert').waitFor()
    await modal.getByLabel('备份密码', { exact: true }).fill(secret)
    await submit()
    await modal.getByText('确认恢复个人设置', { exact: true }).waitFor()
    assert.equal(await label('显示名称').inputValue(), '保留本机')
    await shot('restore')
    await submit()
    await ready()
    assert.equal(await label('显示名称').inputValue(), '示例用户')
    assert.equal(traffic.length, 0)
    await click('配置登录')
    await modal.getByLabel('项目地址').fill(origin)
    await modal.getByLabel('可发布密钥').fill(publishable)
    await submit()
    await ready()
    await button('使用 Apple 登录').waitFor()
    await click('使用 Google 登录')
    await click('检查云端备份')
    await click('上传')
    await protect()
    await button('恢复').waitFor()
    await edit('本地修改')
    await click('恢复')
    await modal.getByLabel('备份密码', { exact: true }).fill(secret)
    await submit()
    await modal.getByText('确认恢复个人设置', { exact: true }).waitFor()
    await submit()
    await ready()
    assert.equal(await label('显示名称').inputValue(), '示例用户')
    await click('删除备份')
    await submit()
    await ready()
    await click('退出登录')
    await submit()
    await ready()
    await click('使用 Apple 登录')
    await button('检查云端备份').waitFor()
    await page.setViewportSize({ width: 810, height: 620 })
    assert.equal(await settings.evaluate((el) => el.scrollWidth > el.clientWidth), false)
    await click('移除')
    await submit()
    await ready()
    await button('配置登录').waitFor()
    assert.equal(fs.existsSync(path.join(dir, 'account.bin')), false)
    await page.setViewportSize({ width: 1080, height: 755 })
    await click('引擎与账号')
    await label('配置名称').fill('本地演示')
    await label('配置名称').press('Enter')
    await button('取消关联 本地演示').waitFor()
    await label('配置名称').fill('同一目录')
    await click('关联目录')
    await page.getByText('该目录已关联，可在模型菜单中选择。').waitFor()
    await click('取消关联 本地演示')
    await modal.getByText('保留关联').waitFor()
    await shot('unlink')
    await page.keyboard.press('Escape')
    await ready()
    await click('取消关联 本地演示')
    await modal.getByRole('button', { name: '取消关联', exact: true }).click()
    await ready()
    await button('取消关联 本地演示').waitFor({ state: 'hidden' })
    await page.getByText('已取消关联，原目录和历史记录已保留。').waitFor()
    assert.equal(fs.readFileSync(path.join(profile, 'config.toml'), 'utf8'), 'model = "fixture"')
    assert.deepEqual(errors, [])
    console.log(
      'Profile UI passed: local recovery, validation, PKCE, explicit cloud versions, restore and sign-out'
    )
  } catch (error) {
    console.error(await page.getByRole('alert').allTextContents())
    throw error
  } finally {
    await browser.close()
    host.close()
    await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 4 })
  }
}
main().catch((err) => {
  console.error(err)
  process.exitCode = 1
})
