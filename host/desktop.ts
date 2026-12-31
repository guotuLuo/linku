import { app, BrowserWindow, Menu, dialog, session } from 'electron'
import path from 'node:path'
import { start } from './server'
import type { ChooseDirectory } from './types'
let main: BrowserWindow | undefined, server: Awaited<ReturnType<typeof start>> | undefined
const testDir = process.env.BULLBEAR_DATA
// Keep the same profile and instance lock as the pre-linku desktop client.
app.setPath('userData', testDir ? path.resolve(testDir) : path.join(app.getPath('appData'), 'BullBear'))
app.setAppUserModelId('linku.Workbench')
if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => {
    if (main) {
      if (main.isMinimized()) main.restore()
      main.focus()
    }
  })
  app
    .whenReady()
    .then(async () => {
      const chooseDirectory: ChooseDirectory = async (kind) => {
        if (!main) return null
        const chosen = await dialog.showOpenDialog(main, {
          title: kind === 'account' ? '选择 Codex 账号目录' : '打开文件夹',
          buttonLabel: '选择文件夹',
          properties: ['openDirectory'],
        })
        return chosen.canceled ? null : chosen.filePaths[0]
      }
      server = await start({
        dir: path.join(app.getPath('userData'), 'store'),
        desktopDir:
          process.env.BULLBEAR_TEST_HIDDEN === '1'
            ? path.join(app.getPath('userData'), 'test-desktop')
            : app.getPath('desktop'),
        port: Number(process.env.BULLBEAR_PORT || 0),
        publicUrl: process.env.BULLBEAR_PUBLIC_URL,
        chooseDirectory,
      })
      session.defaultSession.setPermissionRequestHandler((_contents, _permission, cb) => cb(false))
      session.defaultSession.setPermissionCheckHandler(() => false)
      Menu.setApplicationMenu(null)
      main = new BrowserWindow({
        title: 'linku',
        width: 1240,
        height: 824,
        minWidth: 780,
        minHeight: 580,
        backgroundColor: '#f6f6f6',
        ...(process.platform === 'win32'
          ? {
              titleBarStyle: 'hidden',
              titleBarOverlay: { color: '#00000000', symbolColor: '#808087', height: 48 },
            }
          : {}),
        icon: path.join(__dirname, 'web/linku.ico'),
        show: false,
        webPreferences: {
          nodeIntegration: false,
          sandbox: true,
          contextIsolation: true,
          webSecurity: true,
          devTools: !app.isPackaged,
          partition: 'bullbear-app',
          offscreen: process.env.BULLBEAR_TEST_HIDDEN === '1',
        },
      })
      main.webContents.session.setPermissionRequestHandler((_c, p, cb) =>
        cb(p === 'clipboard-sanitized-write')
      )
      main.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
      main.webContents.on('will-navigate', (e) => e.preventDefault())
      main.once('ready-to-show', () => {
        if (process.env.BULLBEAR_TEST_HIDDEN !== '1') main?.show()
      })
      await main.loadURL(server.url)
    })
    .catch((err) => {
      if (process.env.BULLBEAR_TEST_HIDDEN !== '1') dialog.showErrorBox('linku 启动失败', err.message)
      console.error(err.message)
      app.quit()
    })
  app.on('window-all-closed', () => app.quit())
  app.on('before-quit', () => server?.close())
}
