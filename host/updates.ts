import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import type { UpdateCommand, UpdateMode, UpdateState } from '../shared/updates'
import {
  type Release,
  type UpdateTarget,
  type UpdateFetch,
  UpdateError,
  releases,
  readFeed,
  verifyRelease,
  newer,
  checkPackage,
  downloadRelease,
} from './update-feed'

export interface UpdateHost {
  version: string
  target?: UpdateTarget
  cache: string
  fetch: UpdateFetch
  changed: (state: UpdateState) => void
  blocked: () => string | undefined
  onExit: boolean
  location?: string
  needsInstall?: boolean
  reveal?: () => void
  install: (file: string, release: Release, guard: () => void, restart: boolean) => Promise<void>
  release: (url: string) => Promise<void>
  quit: () => void
}
const interval = 6 * 60 * 60 * 1000
const modeValue = (input: unknown): input is UpdateMode =>
  input === 'auto' || input === 'notify' || input === 'manual'
const issue = (e: unknown, fallback: string) =>
  e instanceof UpdateError
    ? e.message
    : (e as NodeJS.ErrnoException)?.code === 'ENOSPC'
      ? '磁盘可用空间不足，请清理后重试。'
      : fallback

function local(dir: string, name: string) {
  const file = path.join(dir, name)
  try {
    const stat = fs.lstatSync(file)
    if (stat.isFile() && stat.size <= 32768) return fs.readFileSync(file, 'utf8')
  } catch {}
  return ''
}
function write(dir: string, name: string, content: string) {
  const file = path.join(dir, name)
  const temp = file + '.' + randomUUID()
  fs.writeFileSync(temp, content, { flag: 'wx', mode: 0o600, flush: true })
  try {
    fs.renameSync(temp, file)
  } catch (err) {
    fs.unlinkSync(temp)
    throw err
  }
}

export function createUpdates(host: UpdateHost, signingKey?: string) {
  const { cache, version: current, target } = host
  let timer: NodeJS.Timeout | undefined
  let operation: AbortController | undefined
  let candidate: Release | undefined
  let paused: string | undefined
  let stopped = false
  let checked = 0
  let state: UpdateState = {
    current,
    phase: target ? 'idle' : 'unsupported',
    mode: 'auto',
    onExit: host.onExit,
    location: host.location,
    needsInstall: host.needsInstall,
  }
  try {
    fs.mkdirSync(cache, { recursive: true, mode: 0o700 })
    if (!fs.lstatSync(cache).isDirectory()) throw Error()
    const prefs = JSON.parse(local(cache, 'preferences.json') || '{}')
    if (modeValue(prefs.mode)) state.mode = prefs.mode
    if (typeof prefs.paused === 'string') paused = prefs.paused
  } catch {
    state.mode = 'manual'
  }
  function change(patch: Partial<UpdateState>) {
    state = { ...state, ...patch }
    if (!stopped) host.changed({ ...state })
  }
  function persist(mode: UpdateMode, skip?: string) {
    write(cache, 'preferences.json', JSON.stringify({ mode, paused: skip }))
    paused = skip
  }
  function safeCache() {
    if (!fs.lstatSync(cache).isDirectory()) throw new UpdateError('更新缓存不可用，请检查目录权限。')
  }
  function schedule(delay = interval) {
    clearTimeout(timer)
    if (!stopped && target && state.mode !== 'manual')
      timer = setTimeout(() => void check(true), delay).unref()
  }
  const fileOf = (r: Release) => path.join(cache, r.name)
  async function removeOld(r: Release) {
    const file = fileOf(r)
    if (fs.existsSync(file)) {
      try {
        await checkPackage(file, r)
        await fs.promises.unlink(file)
      } catch {}
    }
  }
  function details(release: Release) {
    return {
      latest: release.version,
      bytes: release.size,
      notes: release.notes,
      received: 0,
      blocked: undefined,
      error: undefined,
    }
  }
  async function restore() {
    if (!target || operation || stopped) return
    operation = new AbortController()
    try {
      safeCache()
      const saved = local(cache, 'release.json')
      if (!saved) return
      const release = verifyRelease(saved, target, signingKey)
      if (!newer(release.version, current)) {
        await removeOld(release)
        fs.unlinkSync(path.join(cache, 'release.json'))
        return
      }
      candidate = release
      if (!fs.existsSync(fileOf(release))) {
        change({ ...details(release), phase: 'available' })
        return
      }
      change({ ...details(release), phase: 'verifying' })
      await checkPackage(fileOf(release), release)
      change({ phase: 'ready', received: release.size })
    } catch (err) {
      if (candidate) change({ phase: 'available', error: issue(err, '更新包不可用，请重新下载。') })
    } finally {
      operation = undefined
    }
  }
  async function check(automatic = false) {
    if (operation || stopped || !target || (automatic && state.mode === 'manual')) return
    if (automatic && state.phase === 'ready') {
      schedule()
      return
    }
    const previous = state
    const active = (operation = new AbortController())
    change({ phase: 'checking', error: undefined, blocked: undefined })
    checked = Date.now()
    let ok = false
    try {
      safeCache()
      const raw = await readFeed(host.fetch, active.signal)
      active.signal.throwIfAborted()
      const release = verifyRelease(raw, target, signingKey)
      if (
        candidate &&
        (newer(candidate.version, release.version) ||
          (release.version === candidate.version && candidate.sha256 !== release.sha256))
      )
        throw new UpdateError('更新清单与此前验证的版本不一致，已保留现有版本。')
      if (!newer(release.version, current)) {
        change({
          phase: 'current',
          latest: undefined,
          checked: Date.now(),
          notes: undefined,
          bytes: undefined,
          received: undefined,
        })
      } else {
        const old = candidate
        const ready = previous.phase === 'ready' && old?.version === release.version
        write(cache, 'release.json', raw)
        candidate = release
        if (old && old.version !== release.version) void removeOld(old)
        change({
          ...details(release),
          phase: ready ? 'ready' : 'available',
          checked: Date.now(),
          received: ready ? release.size : 0,
        })
      }
      ok = true
    } catch (err) {
      change({
        phase: previous.phase === 'current' ? 'idle' : previous.phase,
        error: active.signal.aborted ? undefined : issue(err, '连接 GitHub 失败，请检查网络或代理后重试。'),
      })
    } finally {
      operation = undefined
      schedule(ok ? interval : 30 * 60 * 1000)
    }
    if (ok && state.mode === 'auto' && candidate && paused !== candidate.version) await download()
  }
  async function download() {
    if (host.needsInstall || operation || !candidate || state.phase !== 'available' || stopped) return
    const active = (operation = new AbortController())
    const release = candidate
    const file = fileOf(release)
    const temp = path.join(cache, 'partial-' + randomUUID() + '.tmp')
    change({ phase: 'downloading', received: 0, error: undefined, blocked: undefined })
    let tick = 0
    try {
      safeCache()
      if (paused) persist(state.mode)
      await downloadRelease(host.fetch, release, temp, active.signal, (n) => {
        if (Date.now() - tick >= 180 || n === release.size) {
          tick = Date.now()
          change({ received: n, phase: n === release.size ? 'verifying' : 'downloading' })
        }
      })
      active.signal.throwIfAborted()
      await fs.promises.rename(temp, file)
      change({ phase: 'ready', received: release.size })
    } catch (err) {
      await fs.promises.unlink(temp).catch(() => {})
      change({
        phase: 'available',
        received: 0,
        error: active.signal.aborted ? undefined : issue(err, '下载未完成，请检查网络和目录权限后重试。'),
      })
    } finally {
      operation = undefined
    }
  }
  function guard() {
    const reason = host.blocked()
    if (reason) throw new UpdateError(reason)
  }
  async function install(restart: boolean) {
    if (host.needsInstall || operation || state.phase !== 'ready' || !candidate || !target || stopped) return
    const release = candidate
    const file = fileOf(release)
    operation = new AbortController()
    let checkedFile = false
    try {
      const blocked = host.blocked()
      if (blocked) {
        change({ blocked })
        return
      }
      change({ phase: 'installing', error: undefined, blocked: undefined })
      safeCache()
      const saved = verifyRelease(local(cache, 'release.json'), target, signingKey)
      if (
        saved.version !== release.version ||
        !newer(saved.version, current) ||
        release.sha256 !== saved.sha256
      )
        throw new UpdateError('请重新检查更新。')
      await checkPackage(file, release)
      checkedFile = true
      guard()
      // The installer must check for new work again immediately before the atomic switch.
      await host.install(file, release, guard, restart)
      stopped = true
      clearTimeout(timer)
      if (restart) host.quit()
    } catch (err) {
      const blocked = host.blocked()
      change({
        phase: checkedFile ? 'ready' : 'available',
        blocked,
        error: blocked
          ? undefined
          : issue(
              err,
              checkedFile
                ? '无法安装更新，请检查安装目录权限，或从发布页下载。'
                : '更新包不可用，请重新下载。'
            ),
      })
    } finally {
      operation = undefined
    }
  }
  async function send(command: UpdateCommand, mode?: UpdateMode) {
    if (stopped) return { ...state }
    if (command === 'state') {
      if (state.phase === 'ready') state.blocked = host.blocked()
    } else if (command === 'reveal') {
      host.reveal?.()
    } else if (command === 'release') {
      await host.release(releases + (state.latest ? '/tag/v' + state.latest : '/latest'))
    } else if (command === 'mode' && modeValue(mode) && state.phase !== 'installing') {
      try {
        safeCache()
        persist(mode)
        change({ mode, error: undefined })
        if (mode !== 'auto' && (state.phase === 'downloading' || state.phase === 'checking'))
          operation?.abort()
        if (mode === 'auto' && state.phase === 'available') void download()
        schedule(5000)
      } catch {
        change({ error: '无法保存更新偏好，请检查本机目录权限。' })
      }
    } else if (command === 'check') void check()
    else if (command === 'download') void download()
    else if (command === 'cancel' && (state.phase === 'checking' || state.phase === 'downloading')) {
      if (state.phase === 'downloading') {
        try {
          persist(state.mode, candidate?.version)
        } catch {
          paused = candidate?.version
        }
      }
      operation?.abort()
    } else if (command === 'restart') void install(true)
    return { ...state }
  }
  return {
    send,
    async start() {
      await restore()
      schedule(12000)
    },
    resume() {
      if (!operation && Date.now() - checked >= interval) schedule(5000)
    },
    installing: () => state.phase === 'installing' && !stopped,
    onExit() {
      if (
        !stopped &&
        state.mode === 'auto' &&
        host.onExit &&
        state.phase === 'ready' &&
        !operation &&
        !host.blocked()
      )
        return install(false)
    },
    close() {
      stopped = true
      clearTimeout(timer)
      operation?.abort()
    },
  }
}
