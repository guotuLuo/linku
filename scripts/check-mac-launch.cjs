// Start the actual legacy release in a throwaway profile. Exercise the single
// instance lock and the app menu without moving, replacing or closing a user app.
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { spawn, execFileSync } = require('node:child_process')
const { _electron } = require('playwright-core')
const { setTimeout: delay } = require('node:timers/promises')
const { version } = require('../package.json')
const { macLocation, macPrompt, installedMac } = require('../build/host/mac-startup')

async function check(root, previous, current) {
  const profile = path.join(root, 'bullbear-check-switch')
  const home = path.join(root, 'home')
  fs.mkdirSync(profile)
  fs.mkdirSync(home)
  const env = {
    ...process.env,
    BULLBEAR_DATA: profile,
    BULLBEAR_CODEX: process.execPath,
    BULLBEAR_TEST_HIDDEN: '1',
    BULLBEAR_PORT: '0',
    BULLBEAR_PUBLIC_URL: '',
    CODEX_HOME: path.join(home, 'codex'),
    DSH_HOME: path.join(home, 'dsh'),
    XDG_DATA_HOME: path.join(home, 'xdg'),
  }
  const executable = (bundle) => path.join(bundle, 'Contents/MacOS/linku')
  const launch = (bundle) =>
    _electron.launch({
      executablePath: executable(bundle),
      // The ad-hoc signatures of the two builds differ. Use Chromium's
      // in-memory keychain so the runner never needs an interactive prompt.
      args: ['--use-mock-keychain'],
      cwd: path.dirname(executable(bundle)),
      env,
      timeout: 30000,
      chromiumSandbox: true,
    })
  const plist = (file, key) =>
    execFileSync('plutil', ['-extract', key, 'raw', '-o', '-', path.join(file, 'Contents/Info.plist')], {
      encoding: 'utf8',
    }).trim()
  assert.equal(plist(previous, 'CFBundleShortVersionString'), '1.6.0')
  assert.equal(plist(current, 'CFBundleShortVersionString'), version)
  assert.equal(plist(current, 'CFBundleVersion'), version)
  assert.equal(plist(current, 'CFBundleIdentifier'), plist(previous, 'CFBundleIdentifier'))
  assert.ok(
    macPrompt(macLocation(executable(current), home), version, { folder: previous, version: '1.6.0' })
  )
  const fixture = path.join(home, 'Applications/linku.app/Contents')
  fs.mkdirSync(fixture, { recursive: true })
  fs.copyFileSync(path.join(previous, 'Contents/Info.plist'), path.join(fixture, 'Info.plist'))
  assert.equal(installedMac(home)?.version, '1.6.0')
  const old = await launch(previous)
  try {
    // The legacy startup handler quits on ERR_ABORTED if the window closes
    // while loadURL is still pending. Exercise a fully loaded workspace.
    const previousPage = await old.firstWindow({ timeout: 30000 })
    await previousPage.waitForLoadState('load')
    await previousPage.locator('.brandHome').waitFor({ timeout: 20000 })
    assert.equal(await old.evaluate(({ app }) => app.getVersion()), '1.6.0')
    await old.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
    await delay(400)
    assert.equal(await old.evaluate(({ app }) => app.hasSingleInstanceLock()), true)
    const attempt = spawn(executable(current), ['--use-mock-keychain'], {
      cwd: root,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let logs = ''
    for (const stream of [attempt.stdout, attempt.stderr])
      stream.on('data', (d) => {
        logs += d.toString()
      })
    const done = new Promise((resolve, reject) => {
      attempt.on('error', reject)
      attempt.on('close', (code) => resolve(code))
    })
    const result = await Promise.race([done, delay(25000, 'timeout', { ref: false })])
    assert.equal(result, 0, logs.slice(-600))
    assert.ok(logs.includes('linku:workspace-in-use ' + version), logs.slice(-600))
    assert.equal(await old.evaluate(({ app }) => app.getVersion()), '1.6.0')
    console.log(
      'Confirmed that closing only the 1.6.0 window keeps the lock. New build reported the conflict and left 1.6.0 running.'
    )
  } finally {
    await old.close()
  }

  const latest = await launch(current)
  const checkUpdates = () =>
    latest.evaluate(({ Menu, BrowserWindow }) => {
      const action = Menu.getApplicationMenu().items[0].submenu.items.find(
        (item) => item.label === '检查更新…'
      )
      if (!action) throw Error('missing update menu')
      action.click(undefined, BrowserWindow.getAllWindows()[0], {})
    })
  try {
    const page = await latest.firstWindow({ timeout: 30000 })
    await page.getByRole('button', { name: '个人设置', exact: true }).waitFor({ timeout: 20000 })
    assert.equal(await latest.evaluate(({ app }) => app.getVersion()), version)
    const running = await latest.evaluate(({ app }) => ({ exe: process.execPath, home: app.getPath('home') }))
    assert.equal(fs.realpathSync.native(executable(current)), fs.realpathSync.native(running.exe))
    const label = macLocation(running.exe, running.home).label
    async function confirm(page) {
      await page.getByText('正在运行的应用', { exact: true }).waitFor({ timeout: 10000 })
      assert.equal((await page.evaluate(() => window.linkuUpdates.send('state'))).current, version)
      assert.equal(await page.locator('.runningLocation small').innerText(), label)
      assert.ok((await page.locator('.settingsRail').innerText()).includes(version))
    }
    await checkUpdates()
    await confirm(page)
    await latest.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
    await delay(400)
    const next = latest.waitForEvent('window', { timeout: 25000 })
    await checkUpdates()
    await confirm(await next)
    console.log(
      'After normal quit, new version launched in same profile. Native check menu works with and without a window.'
    )
  } finally {
    await latest.close()
  }
}
if (process.platform !== 'darwin') throw Error('Use the macOS runner')
const root = fs.mkdtempSync(path.join(fs.realpathSync.native('/tmp'), 'linku-switch-'))
check(root, ...process.argv.slice(2).map((p) => path.resolve(p)))
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
  .finally(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }))
