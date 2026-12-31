import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { parse as toml } from 'smol-toml'
import { parse as json } from 'jsonc-parser'
import { parse as yaml } from 'yaml'
import { codexHome } from './catalog'
import type { Config, Executable } from './types'
import type { Capabilities, Engine } from '../shared/contracts'

const safe = /^[\w-]{1,100}$/
function read(file: string, parse: (s: string) => unknown) {
  try {
    const stat = fs.lstatSync(file)
    if (stat.isFile() && stat.size < 4e6 && stat.nlink === 1)
      return parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>
  } catch {
    /* missing or incomplete config */
  }
  return {}
}
function folder(engine: Engine, config: Partial<Config>) {
  if (engine === 'Codex') return config.home || codexHome()
  if (engine === 'DSH') return process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
  return (
    process.env.OPENCODE_CONFIG_DIR ||
    path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'opencode')
  )
}
export function discover(engine: Engine, config: Partial<Config>, project?: string) {
  const names = new Map<string, { name: string; source: string; path: string }>()
  const home = folder(engine, config)
  const tag = engine === 'Codex' ? '.codex' : engine === 'OpenCode' ? '.opencode' : '.dsh'
  function scan(dir: string, source: string, depth = 0) {
    try {
      if (!fs.lstatSync(dir).isDirectory() || path.relative(dir, fs.realpathSync.native(dir))) return
      for (const item of fs.readdirSync(dir, { withFileTypes: true }).slice(0, 400)) {
        if (!item.isDirectory()) continue
        const root = path.join(dir, item.name),
          file = path.join(root, 'SKILL.md')
        if (item.name === '.system' && depth === 0) {
          scan(root, source, 1)
          continue
        }
        if (!safe.test(item.name)) continue
        const st = fs.lstatSync(file, { throwIfNoEntry: false })
        if (st?.isFile() && st.nlink === 1 && st.size < 524288 && !names.has(item.name))
          names.set(item.name, { name: item.name, path: file, source })
      }
    } catch {
      /* optional root */
    }
  }
  if (project) {
    scan(path.join(project, tag, 'skills'), '项目')
    scan(path.join(project, '.agents', 'skills'), '项目')
  }
  scan(path.join(home, 'skills'), engine)
  scan(path.join(os.homedir(), '.agents', 'skills'), '个人')
  const servers = new Map<string, Capabilities['servers'][number]>()
  function add(raw: unknown) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return
    for (const [name, value] of Object.entries(raw)) {
      if (safe.test(name) && value && typeof value === 'object')
        servers.set(name, { name, enabled: value.enabled !== false && !value.disabled })
    }
  }
  if (engine === 'Codex') {
    for (const file of ['config.toml', ...(config.profile ? [config.profile + '.config.toml'] : [])]) {
      const cfg = read(path.join(home, file), toml)
      add(cfg?.mcp_servers)
    }
  } else if (engine === 'OpenCode') {
    const files = [
      path.join(home, 'opencode.json'),
      path.join(home, 'opencode.jsonc'),
      process.env.OPENCODE_CONFIG,
    ]
    if (project) files.push(path.join(project, 'opencode.json'), path.join(project, 'opencode.jsonc'))
    for (const f of files) if (f) add(read(f, json)?.mcp)
  } else {
    for (const f of [
      'cordis.patch.yml',
      'profiles/headless/cordis.patch.yml',
      'profiles/desktop/cordis.patch.yml',
    ]) {
      const cfg = read(path.join(home, f), (s) => yaml(s, { maxAliasCount: 20 }))
      if (Array.isArray(cfg))
        for (const x of cfg) if (/mcp/i.test(x?.id || '')) add(x?.config?.servers || x?.config?.mcpServers)
      add(cfg?.mcpServers)
    }
    add(read(path.join(home, 'mcp.json'), json)?.mcpServers)
  }
  return { skills: [...names.values()], servers: [...servers.values()] }
}
const statuses: Record<string, string> = {
  connected: '已连接',
  failed: '连接失败',
  disabled: '已停用',
  authenticationRequired: '需登录',
  cancelled: '已取消',
  notStarted: '未启动',
  starting: '连接中',
}
// Only on an explicit user probe. Never send URLs, headers, command lines, auth data or tool payloads to the UI.
export async function inspect(
  engine: Engine,
  spec: Executable,
  config: Partial<Config>,
  project?: string,
  probe = false
): Promise<Capabilities> {
  const { skills, servers } = discover(engine, config, project)
  const result: Capabilities = {
    skills: skills.map(({ name, source }) => ({ name, source })),
    servers,
    binary: spec.exe,
    login: '未检测',
  }
  if (!probe) return result
  const env = { ...process.env, ...spec.env }
  for (const k of Object.keys(env)) if (/^BULLBEAR_/i.test(k)) delete env[k]
  const codex = engine === 'Codex'
  const args = codex
    ? [
        ...(config.profile ? ['--profile', config.profile] : []),
        ...(config.disabled || []).flatMap((n) => ['-c', 'mcp_servers.' + n + '.enabled=false']),
        'app-server',
        '--disable',
        'plugins',
        '--disable',
        'apps',
      ]
    : ['--version']
  if (codex) env.CODEX_HOME = folder(engine, config)
  return new Promise((resolve) => {
    const child = spawn(spec.exe, [...(spec.prefix || []), ...args], {
      cwd: os.tmpdir(),
      env,
      windowsHide: true,
    })
    let ended = false,
      ready = false,
      auth = false
    const end = (note?: string) => {
      if (ended) return
      ended = true
      clearTimeout(timer)
      child.stdin.end()
      if (child.exitCode === null) child.kill()
      result.note = note
      resolve(result)
    }
    const timer = setTimeout(() => end('检测超时'), 12000)
    const send = (id: number | undefined, method: string, params: object) =>
      child.stdin.write(JSON.stringify({ id, method, params }) + '\n')
    child.stderr.resume()
    child.once('error', () => end('启动失败'))
    child.stdin.once('error', () => end('连接已关闭'))
    child.once('close', (code) =>
      end(!code && !codex ? 'CLI 可用，当前接口未报告登录或 MCP 连接状态' : '未完成检测')
    )
    if (!codex) {
      child.stdout.resume()
      return
    }
    createInterface({ input: child.stdout }).on('line', (line) => {
      if (ended) return
      try {
        const m = JSON.parse(line)
        if (m.method) return
        if (m.id === 1) {
          send(undefined, 'initialized', {})
          send(2, 'account/read', { refreshToken: false })
          send(3, 'mcpServerStatus/list', { limit: 100 })
        } else if (m.id === 2) {
          auth = true
          result.login = m.result?.account
            ? '已登录'
            : m.result?.requiresOpenaiAuth
              ? '需登录'
              : '未报告登录状态'
        } else if (m.id === 3) {
          ready = true
          for (const s of m.result?.data || []) {
            if (!safe.test(s.name)) continue
            let item = servers.find((x) => x.name === s.name)
            if (!item) {
              item = { name: s.name, enabled: s.runtimeStatus !== 'disabled' }
              servers.push(item)
            }
            item.status = statuses[s.runtimeStatus] || (s.toolsError ? '发现工具失败' : '已配置')
            item.tools = Object.keys(s.tools || {}).length
          }
        }
        if (ready && auth) end('Codex App Server 已响应')
      } catch {
        /* ignore unrelated output */
      }
    })
    send(1, 'initialize', {
      clientInfo: { name: 'bullbear', version: '1' },
      capabilities: { experimentalApi: true },
    })
  })
}
