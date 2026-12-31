import { app, BrowserWindow, Menu, dialog, session } from 'electron'
import path from 'node:path'
import { start } from './server'
import { preparePath } from './agents'
import { macMenuTemplate } from './mac-menu'
import type { ChooseDirectory } from './types'

let main: BrowserWindow | undefined, server: Awaited<ReturnType<typeof start>> | undefined
const isMac = process.platform === 'darwin'
const testDir = process.env.BULLBEAR_DATA
// Keep the Windows profile used by the pre-linku desktop client. macOS never had
// that directory, so it starts with its own private Application Support folder.
app.setPath(
  'userData',
  testDir
    ? path.resolve(testDir)
    : path.join(app.getPath('appData'), process.platform === 'win32' ? 'BullBear' : 'linku')
)
app.setName('linku')
app.setAppUserModelId('linku.Workbench')
preparePath()

// macOS only exposes copy, paste, undo and standard window commands through the
// application menu. Without one, Command-C / Command-V do nothing in Electron.
function installMenu() {
  if (!isMac) return Menu.setApplicationMenu(null)
  Menu.setApplicationMenu(Menu.buildFromTemplate(macMenuTemplate()))
  app.setAboutPanelOptions({
    applicationName: 'linku',
    applicationVersion: app.getVersion(),
    version: app.getVersion(),
  })
}

const chooseDirectory: ChooseDirectory = async (kind) => {
  if (!main) return null
  const chosen = await dialog.showOpenDialog(main, {
    title: kind === 'account' ? '选择 Codex 账号目录' : '打开文件夹',
    buttonLabel: '选择文件夹',
    properties: ['openDirectory'],
  })
  return chosen.canceled ? null : chosen.filePaths[0]
}

async function createWindow() {
  if (main) return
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
      : isMac
        ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 16, y: 18 } }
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
  main.on('closed', () => (main = undefined))
  main.webContents.session.setPermissionRequestHandler((_c, p, cb) =>
    cb(p === 'clipboard-sanitized-write')
  )
  main.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  main.webContents.on('will-navigate', (e) => e.preventDefault())
  main.once('ready-to-show', () => {
    if (process.env.BULLBEAR_TEST_HIDDEN !== '1') main?.show()
  })
  await main.loadURL(server!.url)
}

if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => {
    if (main) {
      if (main.isMinimized()) main.restore()
      main.focus()
    } else if (server) void createWindow()
  })
  app
    .whenReady()
    .then(async () => {
      installMenu()
      if (isMac && !app.isPackaged)
        app.dock?.setIcon(path.join(__dirname, 'web/icon-512.png'))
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
      await createWindow()
    })
    .catch((err) => {
      if (process.env.BULLBEAR_TEST_HIDDEN !== '1') dialog.showErrorBox('linku 启动失败', err.message)
      console.error(err.message)
      app.quit()
    })
  // Closing the last window keeps linku in the Dock on macOS, like other Mac
  // apps. Clicking the Dock icon creates a window on the same local server.
  app.on('window-all-closed', () => {
    if (!isMac) app.quit()
  })
  app.on('activate', () => {
    if (isMac && app.isReady() && server) void createWindow()
  })
  app.on('before-quit', () => server?.close())
}
