import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { pathToFileURL } from 'node:url'
import * as yaml from 'yaml'
import type { Config, HarnessSession } from './types'
import { sessionScope, writableHome } from './codex-runtime'
import { directoryKey, copyHarnessSession, validHarnessId, harnessMedia } from './native-project'
import type { NativeSession } from '../shared/contracts'

interface HarnessModel {
  id: string
  name?: string
  input?: string[]
  contextWindow?: number
  maxTokens?: number
}
interface HarnessProvider {
  displayName?: string
  apiKeyEnv?: string
  api?: string
  baseURL?: string
  defaultInput?: string[]
  models?: HarnessModel[]
}
interface HarnessEntry {
  id: string
  disabled?: boolean
  config?: { model?: string; provider?: string; providers?: Record<string, HarnessProvider> }
}

// Desktop settings are a list of Cordis overrides. Never start the desktop profile or load its plugins.
export function harnessSettings(text: string) {
  const entries: HarnessEntry[] = yaml.parse(text, { logLevel: 'silent', maxAliasCount: 50 })
  if (!Array.isArray(entries)) throw Error('DSH 配置格式错误')
  const providers = new Map<string, HarnessProvider>()
  let selected: HarnessEntry['config']
  for (const e of entries) {
    if (!e?.config || e.disabled) continue
    if (e.id === 'agent-default-model') selected = e.config
    if (e.id !== 'llm-pi-ai') continue
    for (const [key, value] of Object.entries(e.config.providers || {})) {
      if (value && typeof value === 'object' && !Array.isArray(value)) providers.set(key, value)
    }
  }
  return { selected, providers }
}

export function dshHome() {
  return path.resolve(process.env.DSH_HOME || path.join(os.homedir(), '.dsh'))
}

export function desktopSettings() {
  const home = dshHome()
  const file = path.join(home, 'profiles', 'desktop', 'cordis.patch.yml')
  try {
    if (fs.statSync(file).size < 6e6) return harnessSettings(fs.readFileSync(file, 'utf8'))
  } catch {
    // An absent desktop install must not prevent the standalone headless CLI from working.
  }
}

export function dshSessionScope(dir: string, config: Partial<Config>, home = dshHome()) {
  return sessionScope(home, { ...config, id: JSON.stringify([config.id, directoryKey(dir)]) })
}

export function linkDsh(store: string, prior: NativeSession, dir: string, config: Config, threadId: string) {
  const home = dshHome()
  const scope = dshSessionScope(dir, config, home)
  if (prior.storage !== 'local' || prior.scope !== scope) throw Error('DSH 配置或项目已变化。')
  try {
    copyHarnessSession(store, home, scope, prior.id, dir, threadId)
  } catch {
    throw Error('无法关联本机 DSH，请检查原有会话并从「linku 工作台」快捷方式启动。')
  }
}

function sessionRoot(home: string, options: HarnessSession, projectDir: string, config: Partial<Config>) {
  const scope = dshSessionScope(projectDir, config, home)
  const old = options.existing
  if (old && (old.scope !== scope || !validHarnessId(old.id)))
    throw Error('DSH 项目或配置已变化，请切回原配置。')
  const accessible = (folder: string) => {
    try {
      if (!old) fs.mkdirSync(folder, { recursive: true, mode: 0o700 })
      return fs.lstatSync(folder).isDirectory() && writableHome(folder)
    } catch {
      return false
    }
  }
  let root = path.join(home, 'sessions')
  let storage: NativeSession['storage'] = 'native'
  if (options.chatOnly || old?.storage === 'local' || !accessible(root)) {
    if (old?.storage === 'native') throw Error('原 DSH 会话目录不可写，请检查权限。')
    root = path.join(options.store, 'dsh-sessions', scope)
    storage = 'local'
    if (!accessible(root)) throw Error('无法写入 DSH 会话目录。')
  }
  return { root, scope, storage }
}

// ACP resume restores the previous turn's permission and model. Like --permission-mode
// in headless, reapply the host's selection before admitting a project prompt. This
// Cordis plugin is static: no user text, provider settings or filenames enter its source.
const sessionGuard = `
import { realpathSync } from 'node:fs'
export const name = 'bullbear-session'
export const inject = ['permissionPresets', 'agentDefaultModel']
export function apply(ctx) {
  ctx.on('agent/created', ({agent}) => {
    const {session} = agent
    if (session.header.origin === 'subagent') return
    const mode = process.env.DSH_PERMISSION_MODE
    const presets = ctx.get('permissionPresets')
    if (realpathSync.native(session.header.cwd) !== realpathSync.native(process.cwd()) ||
        presets.resolve(mode).sandbox !== mode) throw Error('Unexpected DSH workspace or preset')
    presets.set(session, mode)
    agent.model.select(ctx.get('agentDefaultModel').currentSelection())
  })
  ctx.provide('bullbearSession', true)
}
`

// Keep the original DSH session store and header cwd. A Windows --add-dir grant only
// covers DSH file tools. The PowerShell sandbox uses the session working directory.
const recentWorkspace = `
import { realpathSync } from 'node:fs'
export const name = 'linku-workspace'
export const inject = ['workingDirectory']
export function apply(ctx) {
  ctx.on('agent/created', async ({agent, signal}) => {
    if (agent.session.header.origin === 'subagent') return
    const root = process.env.LINKU_TURN_DIRECTORY || process.cwd()
    const actual = await ctx.workingDirectory.set(agent, root, signal)
    if (realpathSync.native(actual) !== realpathSync.native(root)) throw Error('Unexpected DSH working directory')
  })
}
`

// Even --dump-config rewrites profiles/headless/cordis.yml. Give the launcher its own
// writable home and let it apply the original user layers in their normal order.
export function dshRuntime(
  dir: string,
  options?: {
    config: Partial<Config>
    imageTurn?: boolean
    disablePowerShell?: boolean
    session?: HarnessSession
    projectDir?: string
  }
) {
  const home = dshHome()
  const runtime = path.join(dir, 'dsh')
  const persistence =
    options?.session && options.projectDir
      ? sessionRoot(home, options.session, options.projectDir, options.config)
      : undefined
  const files = [
    path.join(home, 'profiles/headless/cordis.patch.yml'),
    path.join(home, 'cordis.patch.yml'),
  ].filter((file) => fs.existsSync(file))
  if (options) {
    const extra: object[] = dshPatch(options.config) || []
    if (options.session?.chatOnly) {
      const plugin = path.join(dir, 'workspace.mjs')
      fs.writeFileSync(plugin, recentWorkspace, { mode: 0o600, flag: 'wx' })
      extra.push({ insert: [{ id: 'linku-workspace', name: pathToFileURL(plugin).href }] })
    }
    if (options.imageTurn) {
      const { provider, model, base } = options.config
      if (!provider || !(model || base)) throw Error('无法确定 DSH 图片模型，请刷新配置并选择模型。')
      const inject = ['acpAppStartup']
      if (persistence) {
        const guard = path.join(dir, 'session.mjs')
        fs.writeFileSync(guard, sessionGuard, { mode: 0o600, flag: 'wx' })
        extra.push({ insert: [{ id: 'bullbear-session', name: pathToFileURL(guard).href }] })
        inject.push('bullbearSession')
      }
      extra.push({ id: 'acp', inject, config: { provider, model: model || base } })
    }
    // Share just the session store, keeping the headless runtime and patches disposable.
    if (persistence && options.session) {
      extra.push({ id: 'session-persistence-jsonl', config: { root: persistence.root } })
      // Future headless turns must resolve the same image references as ACP.
      const dshHome =
        persistence.storage === 'native'
          ? home
          : harnessMedia(options.session.store, options.session.threadId)
      extra.push({ id: 'attachment-local', config: { dshHome } })
      extra.push({
        id: 'system-prompt',
        config: {
          personaPrefix:
            'You are a coding agent powered by the {{model}} model. ' + options.session.instructions,
        },
      })
    }
    // Let DSH use the first user question without an extra model call.
    extra.push({ id: 'session-title-llm', disabled: true })
    if (options.disablePowerShell) extra.push({ id: 'tool-pwsh', disabled: true })
    // DSH resolves references through its native credentials plugin. Never read or copy its store.
    if (fs.existsSync(path.join(home, '.credentials.yaml'))) {
      extra.push({
        id: 'credentials',
        ...(options.config.profile === 'desktop' ? { disabled: false } : {}),
        config: { dshHome: home, watch: false },
      })
    }
    const file = path.join(dir, 'model.yml')
    fs.writeFileSync(file, JSON.stringify(extra), { mode: 0o600, flag: 'wx' })
    files.push(file)
  }
  return { home: runtime, patches: files, persistence }
}

// The host alone builds this one-turn overlay. Do not copy UI plugins, tools, headers or API keys.
export function dshPatch(config: Partial<Config>) {
  const { provider, profile } = config
  if (!provider) return
  const model = config.model || (profile === 'desktop' ? config.base : '')
  if (!model) return
  const choice = { id: 'agent-default-model', config: { provider, model } }
  if (profile !== 'desktop') return [choice]

  const source = desktopSettings()?.providers.get(provider)
  if (!source) throw Error('DSH 桌面供应商已变化，请刷新模型列表')
  const { api, apiKeyEnv, baseURL } = source
  const url = typeof baseURL === 'string' && URL.canParse(baseURL) ? new URL(baseURL) : null
  if (
    !url ||
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    typeof api !== 'string' ||
    !/^[\w.-]+$/.test(api) ||
    (apiKeyEnv !== undefined && (typeof apiKeyEnv !== 'string' || !/^[A-Za-z_]\w*$/.test(apiKeyEnv)))
  ) {
    throw Error('DSH 桌面供应商配置不兼容，请检查接口地址和密钥环境变量')
  }
  const item = Array.isArray(source.models) ? source.models.find((m) => m?.id === model) : undefined
  const input = item?.input ?? source.defaultInput
  const selected = {
    id: model,
    name: typeof item?.name === 'string' ? item.name : model,
    input:
      Array.isArray(input) && input.length && input.every((v) => v === 'text' || v === 'image')
        ? input
        : undefined,
    contextWindow: typeof item?.contextWindow === 'number' ? item.contextWindow : undefined,
    maxTokens: typeof item?.maxTokens === 'number' ? item.maxTokens : undefined,
  }
  const route = { displayName: provider, api, apiKeyEnv, baseURL, models: [selected] }
  return [choice, { id: 'llm-pi-ai', config: { providers: { [provider]: route } } }]
}
