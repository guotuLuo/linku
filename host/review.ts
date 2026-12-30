import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createTwoFilesPatch } from 'diff'
import { checkedFolder, git, isGitRoot, changes, visiblePart, privateEntry, redact } from './workspace'
import type { Project, Turn, ChangeSet } from '../shared/contracts'

type Image = { files: Map<string, string>; skipped: Set<string>; partial: boolean }
const usable = (name: string) =>
  visiblePart(name) &&
  !privateEntry.test(name) &&
  !['.next', 'dist', 'build', 'target', '.venv', 'vendor', 'release', '.stage'].includes(name)
export function image(root: string) {
  const snap: Image = { files: new Map(), skipped: new Set(), partial: false }
  let bytes = 0,
    paths = 0
  const walk = (prefix: string, depth: number) => {
    if (depth > 15) {
      snap.partial = true
      return
    }
    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(path.join(root, prefix), { withFileTypes: true })
    } catch {
      snap.partial = true
      return
    }
    for (const entry of entries) {
      if (++paths > 4000 || bytes > 12000000) {
        snap.partial = true
        break
      }
      const name = prefix + entry.name
      if (!usable(entry.name)) continue
      if (entry.isDirectory()) {
        walk(name + '/', depth + 1)
        continue
      }
      snap.skipped.add(name)
      if (!entry.isFile()) continue
      const file = path.join(root, name)
      try {
        const st = fs.lstatSync(file)
        if (!st.isFile() || st.size > 128 * 1024 || st.nlink !== 1) continue
        const buf = fs.readFileSync(file)
        bytes += buf.length
        const text = buf.toString('utf8')
        if (buf.includes(0) || !buf.equals(Buffer.from(text)) || redact(text) !== text) continue
        snap.files.set(name, text)
        snap.skipped.delete(name)
      } catch {
        snap.partial = true
      }
    }
  }
  walk('', 0)
  return snap
}
type Delta = { name: string; before?: string; after?: string }
const location = (dir: string, id: string) => {
  if (!/^[0-9a-f-]{36}$/.test(id)) throw Error('无效记录')
  return path.join(dir, 'reviews', id + '.json')
}
export function discardReview(dir: string, t: Turn) {
  if (t.review) fs.rmSync(location(dir, t.review.id), { force: true })
}
export function capture(dir: string, p: Project, t: Turn, start: Image) {
  const end = image(checkedFolder(p.dir))
  const list: Delta[] = []
  let size = 0
  for (const name of new Set([...start.files.keys(), ...end.files.keys()])) {
    const before = start.files.get(name),
      after = end.files.get(name)
    if (before === after || start.skipped.has(name) || end.skipped.has(name)) continue
    if ((before === undefined && start.partial) || (after === undefined && end.partial)) continue
    size += (before?.length || 0) + (after?.length || 0)
    if (size > 3000000 || list.length >= 80) {
      end.partial = true
      break
    }
    list.push({ name, before, after })
  }
  const id = crypto.randomUUID()
  fs.mkdirSync(path.join(dir, 'reviews'), { recursive: true, mode: 0o700 })
  fs.writeFileSync(location(dir, id), JSON.stringify({ project: p.id, list }), { flag: 'wx', mode: 0o600 })
  t.review = { id, count: list.length, partial: start.partial || end.partial }
}
export function review(dir: string, p: Project, t: Turn, restore?: string[]): ChangeSet {
  const ref = t.review
  if (!ref) throw Error('此轮没有快照')
  const data = JSON.parse(fs.readFileSync(location(dir, ref.id), 'utf8')) as {
    project: string
    list: Delta[]
  }
  if (data.project !== p.id) throw Error('项目不匹配')
  if (restore) {
    const folder = checkedFolder(p.dir)
    const selected = data.list.filter((f) => restore.includes(f.name))
    if (!selected.length || selected.length !== restore.length) throw Error('请选择需要回退的文件')
    const verified = selected.map((f) => {
      const parts = f.name.split('/')
      if (!parts.every(usable)) throw Error('无效路径')
      let file = folder
      for (const part of parts.slice(0, -1)) {
        file = path.join(file, part)
        if (!fs.lstatSync(file).isDirectory() || path.relative(file, fs.realpathSync.native(file)))
          throw Error('路径已变化')
      }
      file = path.join(file, parts.at(-1)!)
      const st = fs.lstatSync(file, { throwIfNoEntry: false })
      if (
        f.after === undefined
          ? !!st
          : !st?.isFile() ||
            st.nlink !== 1 ||
            st.size > 131072 ||
            !fs.readFileSync(file).equals(Buffer.from(f.after))
      )
        throw Error('文件已再次修改，取消回退：' + f.name)
      return { file, f }
    })
    for (const { file, f } of verified) {
      if (f.before === undefined) fs.unlinkSync(file)
      else fs.writeFileSync(file, f.before, { flag: f.after === undefined ? 'wx' : 'w' })
      ;(ref.restored ??= []).push(f.name)
    }
  }
  return {
    branch: '本轮变更',
    total: data.list.length,
    files: data.list.map(({ before, after, name }) => {
      const lines = (
        createTwoFilesPatch(name, name, before ?? '', after ?? '', undefined, undefined, { timeout: 150 }) ??
        ''
      )
        .split('\n')
        .slice(4, -1)
      const truncated = lines.length > 1500 || lines.some((l) => l.length > 2000)
      return {
        name,
        state: before === undefined ? 'A' : after === undefined ? 'D' : 'M',
        plus: lines.filter((l) => l.startsWith('+')).length,
        minus: lines.filter((l) => l.startsWith('-')).length,
        lines: lines.slice(0, 1500).map((l) => l.slice(0, 2000)),
        note: ref.restored?.includes(name)
          ? '已回退'
          : truncated || !lines.length
            ? '预览不完整，请在本机检查'
            : undefined,
      }
    }),
  }
}
export async function gitAction(p: Project, action: unknown, value: string) {
  const cwd = checkedFolder(p.dir)
  if (!(await isGitRoot(cwd))) throw Error('需要 Git 仓库根目录')
  if (action === 'worktree') {
    const branch = 'bullbear/' + crypto.randomUUID().slice(0, 10)
    const target = path.join(path.dirname(cwd), path.basename(cwd) + '-' + branch.split('/')[1])
    if (fs.existsSync(target)) throw Error('工作树目录已存在')
    await git(cwd, ['worktree', 'add', '-b', branch, '--', target, 'HEAD'])
    return { tree: target }
  }
  if (action === 'switch' || action === 'branch') {
    if (
      !value ||
      value.startsWith('-') ||
      value.includes('@{') ||
      /^[\s.]|[\s~^:\\*?\[\x00-\x1f]/.test(value) ||
      value.length > 150
    )
      throw Error('请输入有效的分支名')
    await git(cwd, ['check-ref-format', '--branch', value])
    if ((await git(cwd, ['status', '--porcelain'])).trim())
      throw Error('请先处理工作区变更，或在独立工作树中开发')
    if (action === 'switch') await git(cwd, ['show-ref', '--verify', 'refs/heads/' + value])
    await git(cwd, ['switch', ...(action === 'branch' ? ['-c'] : ['--no-guess']), value])
  } else if (action === 'stage' || action === 'unstage') {
    const names = (await changes(cwd)).files.map((f) => f.name)
    if (!names.includes(value) || !value.split('/').every(usable)) throw Error('请刷新文件列表')
    await git(cwd, [
      '--literal-pathspecs',
      ...(action === 'stage' ? ['add'] : ['restore', '--staged']),
      '--',
      value,
    ])
  } else if (action === 'commit') {
    if (!value.trim()) throw Error('请输入提交说明')
    await git(cwd, ['commit', '-m', value])
  } else if (action === 'push') await git(cwd, ['push'])
  else if (action !== 'status') throw Error('无效操作')
  const branches = (await git(cwd, ['for-each-ref', '--format=%(refname:short)', 'refs/heads/']))
    .split(/\r?\n/)
    .filter(Boolean)
  const current = (await git(cwd, ['branch', '--show-current'])).trim()
  return { text: redact(await git(cwd, ['status', '-sb'])).slice(0, 12000), branches, current }
}

export function terminals() {
  const live = new Map<string, { proc: ChildProcessWithoutNullStreams; output: string }>()
  const stop = (key: string) => {
    const term = live.get(key)
    live.delete(key)
    if (term) {
      term.proc.stdin.end()
      term.proc.kill()
    }
  }
  return {
    close() {
      for (const key of live.keys()) stop(key)
    },
    run(p: Project, command: string, action: unknown) {
      const cwd = checkedFolder(p.dir)
      if (action === 'stop') {
        stop(p.id)
        return { text: '' }
      }
      let term = live.get(p.id)
      if (!term && action === 'send') {
        const env = { ...process.env }
        for (const k of Object.keys(env)) if (k.startsWith('BULLBEAR_')) delete env[k]
        const proc =
          process.platform === 'win32'
            ? spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '-'], {
                cwd,
                env,
                windowsHide: true,
              })
            : spawn('/bin/sh', ['-s'], { cwd, env })
        const entry = { proc, output: '' }
        live.set(p.id, entry)
        term = entry
        const append = (str: string) => {
          entry.output = (entry.output + str).slice(-64000)
        }
        for (const stream of [proc.stdout, proc.stderr]) stream.setEncoding('utf8').on('data', append)
        proc.on('error', () => append('终端启动失败'))
        proc.stdin.on('error', () => append('终端已结束'))
        proc.on('close', () => append('\n终端已结束\n'))
        if (process.platform === 'win32')
          proc.stdin.write(
            '[Console]::InputEncoding=[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)\n'
          )
      }
      if (term && action === 'send' && command.trim()) {
        term.output += '\n› ' + command + '\n'
        term.proc.stdin.write(command + '\n\n')
      }
      return { text: redact(term?.output || '') }
    },
  }
}
