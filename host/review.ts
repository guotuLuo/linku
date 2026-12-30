import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { structuredPatch } from 'diff'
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
function delta(p: Project, start: Image) {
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
  return { list, partial: start.partial || end.partial }
}
export function capture(dir: string, p: Project, t: Turn, start: Image) {
  const { list, partial } = delta(p, start)
  const id = crypto.randomUUID()
  fs.mkdirSync(path.join(dir, 'reviews'), { recursive: true, mode: 0o700 })
  fs.writeFileSync(location(dir, id), JSON.stringify({ project: p.id, list }), { flag: 'wx', mode: 0o600 })
  t.review = { id, count: list.length, partial }
}
type Choice = NonNullable<Turn['decisions']>[number]
function blocks(f: Delta) {
  return (
    structuredPatch(f.name, f.name, f.before ?? '', f.after ?? '', undefined, undefined, { timeout: 150 })
      ?.hunks || []
  )
}
function display(list: Delta[], t?: Turn): ChangeSet {
  return {
    branch: t ? '本轮变更' : '实时变更',
    total: list.length,
    files: list.map((f) => {
      const { name, before, after } = f
      const parts = blocks(f).map((h, i) => ({
        lines: [
          '@@ -' + h.oldStart + ',' + h.oldLines + ' +' + h.newStart + ',' + h.newLines + ' @@',
          ...h.lines,
        ],
        decision: t?.decisions?.find((d) => d.file === name && d.hunk === i)?.action,
      }))
      const lines = parts.flatMap((p) => p.lines)
      const truncated = lines.length > 1500 || lines.some((l) => l.length > 2000)
      const note = t?.review?.restored?.includes(name)
        ? '已回退'
        : truncated || !lines.length
          ? '预览不完整，请在本机检查'
          : undefined
      return {
        name,
        state: before === undefined ? 'A' : after === undefined ? 'D' : 'M',
        plus: lines.filter((l) => l.startsWith('+')).length,
        minus: lines.filter((l) => l.startsWith('-')).length,
        lines: lines.slice(0, 1500).map((l) => l.slice(0, 2000)),
        note,
        parts: !note && t ? parts : undefined,
      }
    }),
  }
}
export function liveReview(p: Project, start: Image) {
  const diff = delta(p, start)
  return { ...display(diff.list), partial: diff.partial }
}
// Hunks refer to exact spans in the original immutable snapshot. Work backwards
// so rejecting an earlier hunk never changes the coordinates of later ones.
function resolved(f: Delta, choices: Choice[]) {
  const rejected = choices.filter((c) => c.file === f.name && c.action === 'reject')
  if (!rejected.length) return f.after
  const hunks = blocks(f)
  if (!hunks.length) throw Error('无法计算变更')
  if (rejected.length === hunks.length) return f.before
  const split = (s: string | undefined) => s?.match(/[^\n]*\n|[^\n]+$/g) ?? []
  const a = split(f.before),
    b = split(f.after)
  for (const c of rejected.sort((x, y) => y.hunk - x.hunk)) {
    const h = hunks[c.hunk]
    b.splice(h.newStart - 1, h.newLines, ...a.slice(h.oldStart - 1, h.oldStart - 1 + h.oldLines))
  }
  return b.join('')
}
export function review(dir: string, p: Project, t: Turn, restore?: string[], choice?: Choice): ChangeSet {
  const ref = t.review
  if (!ref) throw Error('此轮没有快照')
  const data = JSON.parse(fs.readFileSync(location(dir, ref.id), 'utf8')) as {
    project: string
    list: Delta[]
  }
  if (data.project !== p.id) throw Error('项目不匹配')
  const choices = t.decisions || []
  if (choice) {
    const f = data.list.find((f) => f.name === choice.file)
    if (
      !f ||
      !Number.isInteger(choice.hunk) ||
      !display([f], t).files[0].parts?.[choice.hunk] ||
      !['accept', 'reject'].includes(choice.action) ||
      choices.some((c) => c.file === choice.file && c.hunk === choice.hunk)
    )
      throw Error('变更块已处理或不可用')
    restore = [choice.file]
  }
  if (restore) {
    const folder = checkedFolder(p.dir)
    const selected = data.list.filter((f) => restore.includes(f.name))
    if (!selected.length || selected.length !== restore.length) throw Error('请选择需要回退的文件')
    const verified = selected.map((f) => {
      if (ref.restored?.includes(f.name)) throw Error('文件已回退')
      if (!choice && choices.some((c) => c.file === f.name)) throw Error('此文件已经按块处理')
      const expected = resolved(f, choices)
      const result = choice ? resolved(f, [...choices, choice]) : f.before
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
        expected === undefined
          ? !!st
          : !st?.isFile() ||
            st.nlink !== 1 ||
            st.size > 131072 ||
            !fs.readFileSync(file).equals(Buffer.from(expected))
      )
        throw Error('文件已再次修改，取消回退：' + f.name)
      return { file, f, result, expected }
    })
    for (const { file, f, result, expected } of verified) {
      if (expected !== result) {
        if (result === undefined) fs.unlinkSync(file)
        else fs.writeFileSync(file, result, { flag: expected === undefined ? 'wx' : 'w' })
      }
      if (choice) (t.decisions ??= []).push(choice)
      else (ref.restored ??= []).push(f.name)
    }
  }
  return display(data.list, t)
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
