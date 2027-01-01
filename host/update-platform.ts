import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { createHash, randomUUID } from 'node:crypto'
import { UpdateError, type Release } from './update-feed'

// Compare app.asar as one ordinary file, even inside the Electron main process.
const fs: typeof import('node:fs') = process.versions.electron ? require('original-fs') : require('node:fs')
const execute = promisify(execFile)
const same = (a: string, b: string) => !!a && !path.relative(a, b)
type Shortcut = {
  target: string
  args?: string
  cwd?: string
  icon?: string
  iconIndex?: number
  description?: string
}
export interface WindowsShell {
  readShortcutLink: (link: string) => Shortcut
  writeShortcutLink: (link: string, operation: 'create' | 'update', next: Shortcut) => boolean
}
interface Installation {
  exe: string
  current: string
  relaunch: (exe: string, args: string[]) => void
}
interface Windows extends Installation {
  shell: WindowsShell
  desktop: string
  programs: string
  appData: string
  profile: string
}

async function hash(file: string) {
  const h = createHash('sha256')
  for await (const b of fs.createReadStream(file)) h.update(b)
  return h.digest('hex')
}
function directory(dir: string) {
  if (!fs.lstatSync(dir).isDirectory() || !same(dir, fs.realpathSync.native(dir)))
    throw new UpdateError('安装目录已移动或指向其他位置，请从发布页手动安装。')
}
async function identical(a: string, b: string): Promise<boolean> {
  const first = await fs.promises.readdir(a, { withFileTypes: true })
  if ((await fs.promises.readdir(b)).length !== first.length) return false
  for (const item of first) {
    const file = path.join(a, item.name),
      other = path.join(b, item.name)
    const target = await fs.promises.lstat(other)
    if (item.isDirectory() && target.isDirectory()) {
      if (!(await identical(file, other))) return false
    } else if (!item.isFile() || !target.isFile() || (await hash(file)) !== (await hash(other))) return false
  }
  return true
}
async function removeStage(folder: string, parent: string) {
  // Stage is never a version or a profile directory. Never follow a substituted link.
  if (
    !fs.existsSync(folder) ||
    path.dirname(folder) !== parent ||
    !/^\.linku-update-[a-zA-Z0-9]{6}$/.test(path.basename(folder))
  )
    return
  directory(parent)
  directory(folder)
  await fs.promises.rm(folder, { recursive: true, maxRetries: 4 })
}

export function windowsInstallation(options: Windows) {
  const { shell, exe, programs, desktop, appData, profile, relaunch, current } = options
  const root = path.resolve(path.dirname(exe), '..')
  const base = path.dirname(root)
  const installed = same(base, path.join(programs, 'linku')) && path.basename(root) === current
  const previous = path.join(root, 'linku.exe')
  const candidates = new Set<string>()
  const folders = [desktop, base, path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs')]
  const portable = path.resolve(profile, '..')
  if (path.basename(portable).toLowerCase() === 'bullbear-desktop-data') folders.push(path.dirname(portable))
  for (const dir of folders)
    for (const name of ['linku 工作台.lnk', 'linku 本机 Codex.lnk', 'linku.lnk'])
      candidates.add(path.join(dir, name))
  function shortcuts() {
    const results: { link: string; prior: Shortcut }[] = []
    for (const link of candidates) {
      try {
        if (!fs.lstatSync(link).isFile()) continue
        const prior = shell.readShortcutLink(link)
        if (!prior.args && same(prior.target, previous)) results.push({ link, prior })
      } catch {}
    }
    return results
  }
  return {
    onExit: shortcuts().length > 0,
    // Older updaters change only the target. Rename their unmodified launch
    // links on the first run, including an update delivered by an older build.
    normalizeShortcuts() {
      for (const { link, prior } of shortcuts()) {
        if (path.basename(link) !== 'linku 工作台.lnk') continue
        const next = path.join(path.dirname(link), 'linku.lnk')
        try {
          directory(path.dirname(link))
          if (fs.existsSync(next)) continue
          // COPYFILE_EXCL prevents replacing an unrelated link created meanwhile.
          fs.copyFileSync(link, next, fs.constants.COPYFILE_EXCL)
          if (!shell.writeShortcutLink(next, 'update', { ...prior, description: 'linku' })) continue
          const check = shell.readShortcutLink(next)
          const legacy = shell.readShortcutLink(link)
          if (!check.args && !legacy.args && same(legacy.target, previous) && same(check.target, previous))
            fs.unlinkSync(link)
        } catch {
          // A read-only desktop should not block opening the installed app.
        }
      }
    },
    async install(file: string, release: Release, guard: () => void, restart: boolean) {
      if (
        path.basename(exe) !== 'linku.Host.exe' ||
        path.basename(path.dirname(exe)) !== 'runtime' ||
        !fs.existsSync(previous)
      )
        throw new UpdateError('请在完整的 Windows 版本中更新。')
      directory(base)
      directory(root)
      const dest = path.join(base, installed ? release.version : release.name.slice(0, -4))
      if (same(dest, root) || path.dirname(dest) !== base) throw new UpdateError('安装位置异常。')
      const stage = await fs.promises.mkdtemp(path.join(base, '.linku-update-'))
      let moved = false
      try {
        const helper = path.join(root, 'runtime', 'linku.Unpack.exe')
        await execute(helper, [file, stage, release.version, release.sha256], {
          windowsHide: true,
          timeout: 180000,
        }).catch(() => {
          throw new UpdateError('无法解压或验证更新包，请检查磁盘空间和目录权限。')
        })
        directory(stage)
        if (fs.existsSync(dest)) {
          directory(dest)
          if (!(await identical(stage, dest)))
            throw new UpdateError('目标版本目录已存在且内容不同，未覆盖文件。')
          await removeStage(stage, base)
        } else {
          directory(base)
          guard()
          fs.renameSync(stage, dest)
          moved = true
        }
        directory(dest)
        const target = path.join(dest, 'linku.exe')
        const links = shortcuts()
        if (!links.length && !restart) throw new UpdateError('需要在工作台中重启以完成更新。')
        const extra = path.join(base, 'linku.lnk')
        const info = {
          target,
          cwd: dest,
          args: '',
          icon: target,
          iconIndex: 0,
          description: 'linku',
        }
        const changed: typeof links = []
        let created = false
        // No await between the final work check and switching the launch targets.
        guard()
        try {
          for (const entry of links) {
            if (!shell.writeShortcutLink(entry.link, 'update', info))
              throw new UpdateError('无法更新快捷方式。')
            changed.push(entry)
            if (!same(shell.readShortcutLink(entry.link).target, target))
              throw new UpdateError('快捷方式验证失败。')
          }
          if (!links.length) {
            if (fs.existsSync(extra) || !shell.writeShortcutLink(extra, 'create', info))
              throw new UpdateError('无法创建新版入口，请从发布页安装。')
            created = true
            if (!same(shell.readShortcutLink(extra).target, target))
              throw new UpdateError('快捷方式验证失败。')
          }
          if (restart) relaunch(target, ['--after-update'])
        } catch (err) {
          if (created) {
            try {
              if (same(shell.readShortcutLink(extra).target, target)) fs.unlinkSync(extra)
            } catch {}
          }
          for (const entry of changed.reverse()) {
            try {
              shell.writeShortcutLink(entry.link, 'update', entry.prior)
            } catch {}
          }
          throw err
        }
      } finally {
        if (!moved) await removeStage(stage, base).catch(() => {})
      }
    },
  }
}

export function macInstallation(options: Installation) {
  const { exe, current, relaunch } = options
  const bundle = path.resolve(path.dirname(exe), '../..')
  const parent = path.dirname(bundle)
  const supported =
    path.basename(bundle).endsWith('.app') &&
    !bundle.includes('/AppTranslocation/') &&
    !bundle.startsWith('/Volumes/') &&
    path.relative(bundle, exe) === 'Contents/MacOS/linku'
  return {
    onExit: supported,
    async install(file: string, release: Release, guard: () => void, restart: boolean) {
      if (!supported) throw new UpdateError('请先将 linku.app 移到「应用程序」中再更新。')
      directory(bundle)
      directory(parent)
      const stage = await fs.promises.mkdtemp(path.join(parent, '.linku-update-'))
      const prior = path.join(parent, '.linku-backup-' + current + '-' + randomUUID() + '.app')
      let switched = false
      try {
        await execute('/usr/bin/ditto', ['-x', '-k', file, stage], { timeout: 180000 })
        const next = path.join(stage, release.name.slice(0, -4), 'linku.app')
        directory(next)
        const plist = path.join(next, 'Contents/Info.plist')
        const value = async (key: string) =>
          (await execute('/usr/bin/plutil', ['-extract', key, 'raw', '-o', '-', plist])).stdout.trim()
        if (
          (await value('CFBundleIdentifier')) !== 'com.linku.workbench' ||
          (await value('CFBundleShortVersionString')) !== release.version ||
          (await value('CFBundleExecutable')) !== 'linku' ||
          !fs.lstatSync(path.join(next, 'Contents/MacOS/linku')).isFile()
        )
          throw new UpdateError('更新包与当前应用不匹配。')
        await execute('/usr/bin/codesign', ['--verify', '--deep', '--strict', next], { timeout: 60000 })
        directory(bundle)
        guard()
        fs.renameSync(bundle, prior)
        try {
          fs.renameSync(next, bundle)
          switched = true
          if (restart) relaunch(exe, [])
        } catch (err) {
          if (switched) fs.renameSync(bundle, next)
          fs.renameSync(prior, bundle)
          throw err
        }
      } finally {
        await removeStage(stage, parent).catch(() => {})
      }
    },
  }
}
