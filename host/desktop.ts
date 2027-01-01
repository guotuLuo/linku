import { app, BrowserWindow, Menu, dialog, session, safeStorage, powerMonitor, net, shell } from 'electron'
import path from 'node:path'
import { start } from './server'
import { desktopUpdates } from './desktop-updates'
import { catalog } from './catalog'
import { preparePath } from './agents'
import { macMenuTemplate } from './mac-menu'
import type { ChooseDirectory } from './types'
import { exportFormats, fileLimits } from '../shared/contracts'

let main: BrowserWindow | undefined, server: Awaited<ReturnType<typeof start>> | undefined
let updates: ReturnType<typeof desktopUpdates> | undefined
const partition = 'bullbear-app'
const isMac = process.platform === 'darwin'
const profile = process.env.BULLBEAR_DATA
const hidden = process.env.BULLBEAR_TEST_HIDDEN === '1'
// Keep the Windows profile used by the pre-linku desktop client. macOS never had
// that directory, so it starts with its own private Application Support folder.
app.setPath(
  'userData',
  profile
    ? path.resolve(profile)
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
      preload: path.join(__dirname, 'update-preload' + path.extname(__filename)),
      nodeIntegration: false,
      sandbox: true,
      contextIsolation: true,
      webSecurity: true,
      devTools: !app.isPackaged,
      partition,
      offscreen: hidden && !app.isPackaged,
    },
  })
  main.on('closed', () => (main = undefined))
  main.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  main.webContents.on('will-navigate', (e) => e.preventDefault())
  main.once('ready-to-show', () => {
    if (!hidden) main?.show()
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
      if (isMac && !app.isPackaged) app.dock?.setIcon(path.join(__dirname, 'web/icon-512.png'))
      server = await start({
        dir: path.join(app.getPath('userData'), 'store'),
        desktopDir: hidden ? path.join(app.getPath('userData'), 'test-desktop') : app.getPath('desktop'),
        port: Number(process.env.BULLBEAR_PORT || 0),
        publicUrl: process.env.BULLBEAR_PUBLIC_URL,
        chooseDirectory,
        confirmHistoryFolder: async (folder) => {
          if (!main || hidden) return false
          const result = await dialog.showMessageBox(main, {
            type: 'question',
            title: '续接原会话',
            message: '将原文件夹添加到项目并续接？',
            detail: folder,
            buttons: ['添加并续接', '取消'],
            defaultId: 1,
            cancelId: 1,
          })
          return result.response === 0
        },
        desktopAccount: {
          open: (url) => shell.openExternal(url),
          request: (url, init) => net.fetch(url, init),
          choose: async (save) => {
            if (!main || hidden) return null
            const filters = [{ name: 'linku 个人设置', extensions: ['linku'] }]
            if (save) {
              const date = new Date().toISOString().slice(0, 16).replace(/[-:]/g, '')
              const result = await dialog.showSaveDialog(main, {
                title: '导出加密设置',
                defaultPath: 'linku-' + date + '.linku',
                filters,
              })
              return result.canceled ? null : (result.filePath ?? null)
            }
            const result = await dialog.showOpenDialog(main, {
              title: '导入加密设置',
              filters,
              properties: ['openFile'],
            })
            return result.canceled ? null : (result.filePaths[0] ?? null)
          },
        },
        // Chromium follows macOS and Windows system proxies, including PAC.
        makeCatalog: (installed, accounts) => catalog(installed, accounts, (url, options) => net.fetch(url, options)),
        vault: safeStorage.isEncryptionAvailable() ? safeStorage : undefined,
      })
      updates = desktopUpdates(server.origin, () => main, server.updateBlocker, hidden)
      powerMonitor.on('resume', () => {
        server?.resumePhone()
        if (!hidden && app.isPackaged) updates?.resume()
      })
      const desktop = session.fromPartition(partition)
      const blobPrefix = 'blob:' + server.origin + '/'
      desktop.setPermissionRequestHandler((_c, permission, reply) =>
        reply(permission === 'clipboard-sanitized-write')
      )
      desktop.setPermissionCheckHandler((_c, permission) => permission === 'clipboard-sanitized-write')
      // The web client and both desktops export the same local Blob. Only the OS
      // save dialog can choose a destination on the desktop.
      desktop.on('will-download', (event, file, source) => {
        const name = file.getFilename()
        const ext = path.extname(name).slice(1)
        if (
          source !== main?.webContents ||
          !file.getURL().startsWith(blobPrefix) ||
          !exportFormats.some((format) => format === ext) ||
          path.basename(name) !== name ||
          file.getTotalBytes() > fileLimits.exportBytes
        ) {
          event.preventDefault()
          return
        }
        file.setSaveDialogOptions({
          title: '导出会话',
          defaultPath: name,
          filters: [{ name: ext.toUpperCase(), extensions: [ext] }],
        })
      })
      await createWindow()
    })
    .catch((err) => {
      if (!hidden) dialog.showErrorBox('linku 启动失败', err.message)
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
  let exiting = false
  app.on('before-quit', (event) => {
    if (updates?.installing()) {
      event.preventDefault()
      return
    }
    const pending = !exiting && updates?.onExit()
    if (pending) {
      event.preventDefault()
      exiting = true
      void pending.finally(() => app.quit())
      return
    }
    updates?.close()
    server?.close()
  })
}
