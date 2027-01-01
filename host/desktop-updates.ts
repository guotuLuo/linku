import { app, ipcMain, session, shell, type BrowserWindow } from 'electron'
import path from 'node:path'
import { createUpdates } from './updates'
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
    onExit: system.onExit,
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
  // Only this application's top-level desktop document may drive an update.
  // No relay, device protocol, browser API or renderer-provided URL is involved.
  ipcMain.handle('linku:updates', (event, command: UpdateCommand, mode?: UpdateMode) => {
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
    return updater.send(command, mode)
  })
  void updater.start()
  return updater
}
