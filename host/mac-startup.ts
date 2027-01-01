import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { newer } from './update-feed'

const bundleName = 'linku.app'
export function macLocation(exe: string, home: string) {
  const p = path.posix
  const bundle = p.resolve(p.dirname(exe), '../..')
  if (!p.isAbsolute(exe) || !bundle.endsWith('.app') || p.relative(bundle, exe) !== 'Contents/MacOS/linku')
    return
  const parent = p.dirname(bundle)
  const installed = parent === '/Applications' || parent === p.join(home, 'Applications')
  const translocated = bundle.includes('/AppTranslocation/')
  const backup = p.basename(bundle).startsWith('.linku-backup-')
  const transient = translocated || backup || bundle.startsWith('/Volumes/')
  const label = translocated
    ? 'macOS 临时运行位置'
    : backup
      ? '旧版备份'
      : bundle.startsWith(home + '/')
        ? '~' + bundle.slice(home.length)
        : bundle
  return { bundle, installed, transient, label }
}

export type InstalledMac = { folder: string; version: string } | 'unknown' | undefined

// Never offer to replace an unrelated application, a symlink or multiple installations.
export function installedMac(home: string): InstalledMac {
  let installed: InstalledMac
  for (const parent of ['/Applications', path.join(home, 'Applications')]) {
    const folder = path.join(parent, bundleName)
    try {
      const stat = fs.lstatSync(folder, { throwIfNoEntry: false })
      if (!stat) continue
      if (installed || !stat.isDirectory() || fs.realpathSync.native(folder) !== folder) return 'unknown'
      const plist = path.join(folder, 'Contents/Info.plist')
      if (!fs.lstatSync(plist).isFile()) return 'unknown'
      const info = JSON.parse(
        execFileSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', plist], {
          encoding: 'utf8',
          timeout: 3000,
          stdio: ['ignore', 'pipe', 'ignore'],
        })
      )
      if (
        info.CFBundleIdentifier !== 'com.linku.workbench' ||
        info.CFBundleExecutable !== 'linku' ||
        typeof info.CFBundleShortVersionString !== 'string' ||
        !newer(info.CFBundleShortVersionString, '0.0.0')
      )
        return 'unknown'
      installed = { folder, version: info.CFBundleShortVersionString }
    } catch {
      return 'unknown'
    }
  }
  return installed
}

export function macPrompt(location: ReturnType<typeof macLocation>, current: string, existing: InstalledMac) {
  if (
    !location ||
    location.installed ||
    path.posix.basename(location.bundle) !== bundleName ||
    existing === 'unknown'
  )
    return
  if (existing && !newer(current, existing.version)) return
  if (!existing && !location.transient && !location.bundle.includes('/Downloads/')) return
  return {
    message: existing
      ? '将「应用程序」里的 linku 从 ' + existing.version + ' 更新到 ' + current + '？'
      : '将 linku ' + current + ' 安装到「应用程序」？',
    detail: existing
      ? '旧应用会移到废纸篓。工作区和会话保留，安装完成后打开新版。'
      : '安装后可从启动台和 Dock 打开，后续更新会在这个位置安装。',
    buttons: [existing ? '更新并打开' : '安装并打开', '仅运行此副本'],
  }
}

export function allowMacReplacement(before: InstalledMac, after: InstalledMac, conflict: string): boolean {
  return (
    conflict === 'exists' &&
    !!before &&
    before !== 'unknown' &&
    !!after &&
    after !== 'unknown' &&
    before.folder === after.folder &&
    before.version === after.version
  )
}

export function macConflict(version: string) {
  return {
    message: '当前工作区仍由另一个 linku 窗口使用',
    detail:
      '本次打开的 v' +
      version +
      ' 尚未启动。请切到原来的 linku，保存输入并等待任务完成，按 ⌘Q 完全退出后再重试。只点红色关闭按钮会让应用留在后台。',
    buttons: ['重试打开 v' + version, '保留原窗口'],
  }
}
