import { app, BrowserWindow, Menu, dialog, session, safeStorage, powerMonitor, net, shell, clipboard } from 'electron'
import path from 'node:path'
import { start } from './server'
import { desktopUpdates } from './desktop-updates'
import { catalog } from './catalog'
import { preparePath } from './agents'
import { macMenuTemplate } from './mac-menu'
import { macLocation, installedMac, macPrompt, allowMacReplacement, macConflict } from './mac-startup'
import type { ChooseDirectory } from './types'
import { exportFormats, fileLimits } from '../shared/contracts'
import { answerLink } from '../shared/answer-link'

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
  Menu.setApplicationMenu(Menu.buildFromTemplate(macMenuTemplate(async () => {
    if (!updates || !server) return
    updates.open()
    if (!main) await createWindow()
    if (main?.isMinimized()) main.restore()
    if (!hidden) {
      main?.show()
      main?.focus()
    }
  })))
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

function attachAnswerLinks(owner: BrowserWindow, origin: string) {
  const contents = owner.webContents
  const open = async (url: string) => {
    if (owner.isDestroyed()) return
    try {
      await shell.openExternal(url)
    } catch {
      if (owner.isDestroyed()) return
      const result = await dialog.showMessageBox(owner, {
        message: '无法打开默认浏览器',
        buttons: ['复制链接地址', '取消'],
        cancelId: 1,
      })
      if (result.response === 0) clipboard.writeText(url)
    }
  }
  contents.ipc.on('linku:answer-link', (event, raw: unknown) => {
    const frame = event.senderFrame
    if (!frame || frame !== contents.mainFrame || frame.origin !== origin) return
    const url = answerLink(raw)
    if (url) void open(url)
  })
  contents.on('context-menu', (event, params) => {
    const url = answerLink(params.linkURL)
    if (!url || contents.mainFrame.origin !== origin) return
    event.preventDefault()
    Menu.buildFromTemplate([
      { label: '在浏览器中打开', click: () => void open(url) },
      { label: '复制链接地址', click: () => clipboard.writeText(url) },
      ...(params.selectionText ? [{ label: '复制所选文字', click: () => contents.copy() }] : []),
    ]).popup({ window: owner })
  })
}

let firstWindow = true
async function createWindow() {
  if (main) return
  const cold = firstWindow
  firstWindow = false
  main = new BrowserWindow({
    title: 'linku',
    width: 1240,
    height: 824,
    minWidth: 780,
    minHeight: 580,
    backgroundColor: cold ? '#000000' : '#f6f6f6',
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
      additionalArguments: cold ? ['--linku-cold-start'] : [],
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
  attachAnswerLinks(main, server!.origin)
  main.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  main.webContents.on('will-navigate', (e) => e.preventDefault())
  main.once('ready-to-show', () => {
    if (!hidden) main?.show()
  })
  await main.loadURL(server!.url)
}

// A pre-updater Mac build keeps the workspace after its red window button
// closes. The second process owns no workspace and must never quit the first.
async function otherInstance() {
  if (isMac && app.isPackaged) {
    if (hidden) console.log('linku:workspace-in-use', app.getVersion())
    else {
      await app.whenReady()
      const choice = await dialog.showMessageBox({
        type: 'info', ...macConflict(app.getVersion()), defaultId: 1, cancelId: 1,
      })
      if (choice.response === 0) app.relaunch()
    }
  }
}

async function offerMacInstall() {
  if (!isMac || !app.isPackaged || hidden || profile || app.isInApplicationsFolder()) return false
  const home = app.getPath('home')
  const existing = installedMac(home)
  const prompt = macPrompt(macLocation(process.execPath, home), app.getVersion(), existing)
  if (!prompt) return false
  const result = await dialog.showMessageBox({ type: 'question', ...prompt, defaultId: 0, cancelId: 1 })
  if (result.response !== 0) return false
  try {
    if (app.moveToApplicationsFolder({
      conflictHandler: (kind) => allowMacReplacement(existing, installedMac(home), kind),
    })) return true
  } catch {
    // Finder can handle permissions when the native move was denied.
  }
  await dialog.showMessageBox({
    type: 'info', message: '未更改已安装的 linku',
    detail: '本次将运行下载的副本。你可以退出所有 linku 窗口后，把 linku.app 拖进「应用程序」完成安装。',
    buttons: ['知道了'],
  })
  return false
}

if (!app.requestSingleInstanceLock()) {
  void otherInstance().finally(() => app.quit())
} else {
  app.on('second-instance', () => {
    if (main) {
      if (main.isMinimized()) main.restore()
      main.focus()
    } else if (server) void createWindow()
  })
  app
    .whenReady()
    .then(async () => {
      if (await offerMacInstall()) return
      installMenu()
      if (isMac && !app.isPackaged) app.dock?.setIcon(path.join(__dirname, 'web/icon-512.png'))
      server = await start({
        dir: path.join(app.getPath('userData'), 'store'),
        desktopDir: hidden ? path.join(app.getPath('userData'), 'test-desktop') : app.getPath('desktop'),
        phonePlaces: hidden ? [] : [
          { name: '文稿', dir: app.getPath('documents') },
          { name: '下载', dir: app.getPath('downloads') },
          { name: 'Developer', dir: path.join(app.getPath('home'), 'Developer') },
          { name: 'Projects', dir: path.join(app.getPath('home'), 'Projects') },
        ],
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
