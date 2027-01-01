import { app, ipcMain, session, shell, type BrowserWindow } from 'electron'
import path from 'node:path'
import { createUpdates } from './updates'
import { macLocation } from './mac-startup'
import { macInstallation, windowsInstallation } from './update-platform'
import type { UpdateCommand, UpdateMode } from '../shared/updates'

export function desktopUpdates(
  origin: string,
  window: () => BrowserWindow | undefined,
  blocked: () => string | undefined,
  test: boolean
) {
  const win = process.platform === 'win32'
  const version = app.getVersion()
  const mac =
    process.platform === 'darwin' && app.isPackaged
      ? macLocation(process.execPath, app.getPath('home'))
      : undefined
  const profile = app.getPath('userData')
  const options = {
    current: version,
    exe: process.execPath,
    relaunch: (execPath: string, args: string[]) => app.relaunch({ execPath, args }),
  }
  const system = win
    ? windowsInstallation({
        ...options,
        shell,
        profile,
        desktop: app.getPath('desktop'),
        appData: app.getPath('appData'),
        programs: path.join(
          process.env.LOCALAPPDATA || path.resolve(app.getPath('appData'), '../Local'),
          'Programs'
        ),
      })
    : macInstallation(options)
  if (!test && app.isPackaged && 'normalizeShortcuts' in system && typeof system.normalizeShortcuts === 'function')
    system.normalizeShortcuts()
  const target =
    win && process.arch === 'x64'
      ? 'win-x64'
      : process.platform === 'darwin' && process.arch === 'arm64'
        ? 'mac-arm64'
        : undefined
  const updater = createUpdates({
    version,
    target: app.isPackaged && !test ? target : undefined,
    cache: path.join(profile, 'updates'),
    onExit: system.onExit && !mac?.transient,
    location: mac?.label,
    needsInstall: mac?.transient,
    reveal: mac ? () => shell.showItemInFolder(mac.bundle) : undefined,
    install: system.install,
    blocked,
    fetch: (url, init) => session.fromPartition('linku-update').fetch(url, init),
    release: (url) => shell.openExternal(url),
    changed(state) {
      const owner = window()
      if (owner && !owner.isDestroyed() && !owner.webContents.isDestroyed())
        owner.webContents.send('linku:update-state', state)
    },
    quit: () => app.quit(),
  })
  // A native menu command can arrive with the last Mac window closed.
  // Deliver it once the new renderer has mounted the workspace.
  let listening = 0
  let pending = false
  function deliver() {
    const owner = window()
    if (
      !pending ||
      !owner ||
      owner.isDestroyed() ||
      owner.webContents.isDestroyed() ||
      listening !== owner.webContents.id ||
      owner.webContents.isLoadingMainFrame()
    )
      return
    pending = false
    owner.webContents.send('linku:open-updates')
  }
  // Only this application's top-level desktop document may drive an update.
  // No relay, device protocol, browser API or renderer-provided URL is involved.
  ipcMain.handle('linku:updates', (event, command: UpdateCommand | 'listening', mode?: UpdateMode) => {
    const owner = window(),
      frame = event.senderFrame
    if (
      !owner ||
      owner.isDestroyed() ||
      event.sender !== owner.webContents ||
      !frame ||
      frame !== event.sender.mainFrame ||
      new URL(frame.url).origin !== origin
    )
      throw Error('仅本机桌面窗口可以管理更新')
    if (command === 'listening') {
      listening = event.sender.id
      if (event.sender.isLoadingMainFrame()) event.sender.once('did-finish-load', deliver)
      else deliver()
      return
    }
    return updater.send(command, mode)
  })
  void updater.start()
  return {
    ...updater,
    open() {
      pending = true
      deliver()
      void updater.send('check')
    },
  }
}
