import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import * as yaml from 'yaml'
import type { Config, HarnessSession } from './types'
import { sessionScope, writableHome } from './codex-runtime'
import { directoryKey, copyHarnessSession } from './native-project'
import type { NativeSession } from '../shared/contracts'

interface HarnessModel {
  id: string
  name?: string
  contextWindow?: number
  maxTokens?: number
}
interface HarnessProvider {
  displayName?: string
  apiKeyEnv?: string
  api?: string
  baseURL?: string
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

function dshHome() {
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

export function linkDsh(store: string, prior: NativeSession, dir: string, config: Config) {
  const home = dshHome()
  const scope = sessionScope(home, { ...config, id: JSON.stringify([config.id, directoryKey(dir)]) })
  if (prior.storage !== 'local' || prior.scope !== scope) throw Error('DSH 配置或项目已变化。')
  try {
    copyHarnessSession(store, home, scope, prior.id, dir)
  } catch {
    throw Error('无法关联本机 DSH，请检查原有会话并从「BullBear 工作台」快捷方式启动。')
  }
}

function sessionRoot(home: string, options: HarnessSession, projectDir: string, config: Partial<Config>) {
  const scope = sessionScope(home, { ...config, id: JSON.stringify([config.id, directoryKey(projectDir)]) })
  const old = options.existing
  if (old && (old.scope !== scope || !/^session-[a-zA-Z0-9-]{1,100}$/.test(old.id)))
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
  if (old?.storage === 'local' || !accessible(root)) {
    if (old?.storage === 'native') throw Error('原 DSH 会话目录不可写，请检查权限。')
    root = path.join(options.store, 'dsh-sessions', scope)
    storage = 'local'
    if (!accessible(root)) throw Error('无法写入 DSH 会话目录。')
  }
  return { root, scope, storage }
}

// Even --dump-config rewrites profiles/headless/cordis.yml. Give the launcher its own
// writable home and let it apply the original user layers in their normal order.
export function dshRuntime(
  dir: string,
  options?: {
    config: Partial<Config>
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
    // Share just the session store, keeping the headless runtime and patches disposable.
    if (persistence && options.session) {
      extra.push({ id: 'session-persistence-jsonl', config: { root: persistence.root } })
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
  const selected = {
    id: model,
    name: typeof item?.name === 'string' ? item.name : model,
    contextWindow: typeof item?.contextWindow === 'number' ? item.contextWindow : undefined,
    maxTokens: typeof item?.maxTokens === 'number' ? item.maxTokens : undefined,
  }
  const route = { displayName: provider, api, apiKeyEnv, baseURL, models: [selected] }
  return [choice, { id: 'llm-pi-ai', config: { providers: { [provider]: route } } }]
}
