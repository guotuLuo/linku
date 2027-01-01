// Exercise the real settings components and preload without contacting a release
// server, writing user preferences or installing an update in the test runner.
const assert = require('node:assert/strict')
module.exports = async function check({ app, page, theme, shot, version }) {
  const bounds = await app.evaluate(({ BrowserWindow, ipcMain }, version) => {
    const w = BrowserWindow.getAllWindows()[0]
    const state = { phase: 'current', current: version, checked: Date.now(), mode: 'auto', onExit: true }
    if (process.platform === 'darwin') state.location = '/Applications/linku.app'
    ipcMain.removeHandler('linku:updates')
    ipcMain.handle('linku:updates', (_, cmd, mode) => {
      if (cmd === 'mode') state.mode = mode
      if (cmd === 'check') state.phase = 'checking'
      if (cmd === 'cancel') state.phase = 'current'
      return state
    })
    w.webContents.send('linku:update-state', state)
    return w.getSize()
  }, version)
  const mode = page.getByLabel('更新方式', { exact: true })
  await mode.waitFor()
  const verify = async () => {
    await page.waitForTimeout(220)
    const rows = await page.locator('.appUpdate .prefRow').evaluateAll((list) =>
      list.map((row) => {
        const control = row.querySelector('button,select')
        const box = control.getBoundingClientRect()
        const icon = row.querySelector('svg').getBoundingClientRect()
        const css = getComputedStyle(control)
        return [
          Math.round(box.left),
          box.width,
          box.height,
          Math.round(icon.right),
          css.borderRadius,
          css.borderColor,
          css.backgroundColor,
          css.fontSize,
          css.fontWeight,
          control.scrollWidth <= control.clientWidth &&
            row.scrollWidth <= row.clientWidth &&
            box.right <= innerWidth,
        ]
      })
    )
    assert.ok(rows.length >= 3)
    for (const row of rows) {
      assert.equal(row.at(-1), true, 'Update row must fit: ' + row)
      assert.deepEqual(row, rows[0], 'Consistent button, icon and menu geometry')
    }
  }
  for (const scheme of ['dark', 'light']) {
    await theme(scheme)
    await verify()
    await shot(scheme === 'dark' ? 'updates' : 'updates-light')
  }
  await mode.selectOption('notify')
  await page.getByText('发现新版本时，在「我」旁显示提示。', { exact: true }).waitFor()
  await mode.selectOption('manual')
  await page.getByText('只在点击检查更新时连接 GitHub。', { exact: true }).waitFor()
  await mode.selectOption('auto')
  await page.getByRole('button', { name: '检查更新', exact: true }).click()
  await page.getByRole('button', { name: '取消', exact: true }).click()
  await page.getByRole('button', { name: '检查更新', exact: true }).waitFor()
  await page.mouse.move(4, 4)
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(825, 650))
  await verify()
  await shot('updates-compact')
  await app.evaluate(
    ({ BrowserWindow }, bounds) => BrowserWindow.getAllWindows()[0].setSize(...bounds),
    bounds
  )
  console.log('Update preferences, aligned action column in both themes and compact window passed')
}
