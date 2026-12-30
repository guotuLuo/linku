import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import { createInterface } from 'node:readline'
import * as toml from 'smol-toml'
import * as jsonc from 'jsonc-parser'
import { desktopSettings, dshRuntime, harnessSettings } from './dsh'
import { codexStartupError, routeFor } from './codex-run'
import { prepareCodex } from './codex-runtime'
import { version } from '../package.json'
import {
  isEffort,
  type Engine,
  type Limit,
  type ModelInfo,
  type ModelRow,
  type Project,
  type ServiceTier,
} from '../shared/contracts'
import type { Config, Executable, Installed, LocalModel } from './types'

interface LocalConfig {
  model?: string
  model_reasoning_effort?: unknown
  service_tier?: unknown
  model_provider?: string
  model_providers?: Record<string, unknown>
  provider?: Record<string, { models?: Record<string, unknown> }>
}
interface ModelCache {
  models?: {
    slug?: string
    visibility?: string
    hidden?: boolean
    input_modalities?: unknown
    context_window?: unknown
    supported_reasoning_levels?: unknown
    default_reasoning_level?: unknown
    service_tiers?: unknown
    additional_speed_tiers?: unknown
    default_service_tier?: unknown
  }[]
}
interface Subscription {
  defaultModel?: string
  models: ModelInfo[]
  plan: string
  limits: Limit[]
}
type WindowInfo = { usedPercent: number; windowDurationMins?: number | null; resetsAt?: number | null }
type Windows = { primary?: WindowInfo; secondary?: WindowInfo }
interface AccountReply {
  id: number
  error?: unknown
  result?: {
    data?: {
      hidden?: boolean
      id?: string
      model?: string
      inputModalities?: unknown
      supportedReasoningEfforts?: unknown
      defaultReasoningEffort?: unknown
      serviceTiers?: unknown
      additionalSpeedTiers?: unknown
      defaultServiceTier?: unknown
      isDefault?: boolean
    }[]
    account?: { type: string; planType?: string }
    rateLimitsByLimitId?: { codex?: Windows }
    rateLimits?: Windows
  }
}
const execute = promisify(execFile)
const modelName = (s: unknown): s is string =>
  typeof s === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,149}$/.test(s)
const providerName = (s: unknown): s is string =>
  typeof s === 'string' && /^[A-Za-z0-9_][\w.-]{0,89}$/.test(s)
function read<T extends object>(f: string, parse: (s: string) => unknown): Partial<T> {
  try {
    if (fs.statSync(f).size < 6e6) {
      const value = parse(fs.readFileSync(f, 'utf8'))
      if (value && typeof value === 'object' && !Array.isArray(value)) return value as Partial<T>
    }
  } catch {}
  return {}
}
function entry(id: string, label: string, base = '', extra: Partial<LocalModel> = {}): LocalModel {
  return { id, label, base: modelName(base) ? base : '', models: [], ...extra }
}
function speed(tier: unknown): ServiceTier | undefined {
  if (tier === 'fast' || tier === 'priority') return 'priority'
  if (tier === 'default') return 'default'
}
function capabilities(tiers: unknown, legacy: unknown, defaultEffort: unknown, defaultTier: unknown) {
  const fast = Array.isArray(tiers)
    ? tiers.some((t) => t?.id === 'priority' || t?.id === 'fast')
    : Array.isArray(legacy) && legacy.includes('fast')
  return {
    fast,
    defaultEffort: isEffort(defaultEffort) ? defaultEffort : undefined,
    defaultTier: speed(defaultTier),
  }
}
function media(input: unknown, size?: unknown) {
  return {
    ...(Array.isArray(input) && input.length ? { image: input.includes('image') } : {}),
    ...(typeof size === 'number' && Number.isSafeInteger(size) && size > 0 ? { window: size } : {}),
  }
}
function add(
  target: Pick<ModelRow, 'models'>,
  id: unknown,
  efforts?: unknown,
  options?: Pick<ModelInfo, 'image' | 'window' | 'fast' | 'defaultEffort' | 'defaultTier'>
) {
  if (!modelName(id)) return
  const levels = Array.isArray(efforts)
    ? efforts
        .map((x) => x?.effort || x?.reasoningEffort)
        .filter((x) => typeof x === 'string' && /^\w+$/.test(x))
    : undefined
  const exists = target.models.find((x) => x.id === id)
  if (!exists) target.models.push({ id, efforts: levels, ...options })
  else {
    if (levels?.length) exists.efforts = levels
    if (options) Object.assign(exists, options)
  }
}
function codexHome() {
  return path.resolve(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'))
}
function codexEntries(accounts: Project[]) {
  const result: LocalModel[] = []
  for (const account of [{ id: 'default', name: '本机 Codex', dir: codexHome() }, ...accounts]) {
    const cfg = read<LocalConfig>(path.join(account.dir, 'config.toml'), toml.parse)
    const cache = read<ModelCache>(path.join(account.dir, 'models_cache.json'), JSON.parse)
    const push = (suffix: string, label: string, config: LocalConfig, extra: Partial<LocalModel>) => {
      const provider = config.model_provider || 'openai'
      const native = provider === 'openai'
      const id = account.id + suffix
      const item = entry(id, label, config.model, {
        native,
        scope: account.id,
        home: account.dir,
        provider: providerName(config.model_provider) ? config.model_provider : undefined,
        ...extra,
      })
      if (isEffort(config.model_reasoning_effort)) item.configuredEffort = config.model_reasoning_effort
      if (native) item.configuredTier = speed(config.service_tier)
      if (native && Array.isArray(cache.models))
        for (const x of cache.models) {
          if (x?.visibility !== 'hide' && x?.hidden !== true)
            add(item, x?.slug, x?.supported_reasoning_levels, {
              ...media(x.input_modalities, x.context_window),
              ...capabilities(
                x?.service_tiers,
                x?.additional_speed_tiers,
                x?.default_reasoning_level,
                x?.default_service_tier
              ),
            })
        }
      add(item, item.base)
      result.push(item)
    }
    push('', account.name + (cfg.model_provider ? ' · ' + cfg.model_provider : ''), cfg, {})
    let names: string[] = []
    try {
      names = fs.readdirSync(account.dir)
    } catch {}
    for (const f of names.filter((n) => n.endsWith('.config.toml'))) {
      const profile = f.slice(0, -12)
      if (!providerName(profile)) continue
      const p = read<LocalConfig>(path.join(account.dir, f), toml.parse)
      push(':profile:' + profile, account.name + ' · ' + profile, { ...cfg, ...p }, { profile })
    }
    for (const provider of Object.keys(cfg.model_providers || {})) {
      if (!providerName(provider) || provider === cfg.model_provider || provider === 'openai') continue
      push(
        ':provider:' + provider,
        account.name + ' · ' + provider,
        { model_provider: provider },
        { provider, required: true }
      )
    }
  }
  return result
}
function localEnvironment(spec: Executable) {
  const env = { ...process.env, ...spec.env }
  for (const key of Object.keys(env)) if (key.startsWith('BULLBEAR_')) delete env[key]
  return env
}
async function openCodeEntries(spec: Executable | null) {
  const map = new Map<string, LocalModel>()
  function register(provider: string, id: string, metadata?: unknown) {
    if (!providerName(provider) || !modelName(id)) return
    const row = map.get(provider) ?? entry('provider:' + provider, provider, '', { provider, required: true })
    map.set(provider, row)
    const info = metadata as { modalities?: { input?: unknown }; limit?: { context?: unknown } } | undefined
    add(row, id, undefined, media(info?.modalities?.input, info?.limit?.context))
  }
  const folder =
    process.env.OPENCODE_CONFIG_DIR ||
    path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'opencode')
  const configs = ['opencode.jsonc', 'opencode.json'].map((n) => path.join(folder, n))
  if (process.env.OPENCODE_CONFIG) configs.unshift(process.env.OPENCODE_CONFIG)
  const base = entry('default', 'OpenCode 默认配置')
  for (const f of configs) {
    const cfg = read<LocalConfig>(f, (s) => jsonc.parse(s))
    if (!base.base && modelName(cfg.model)) base.base = cfg.model
    for (const [provider, p] of Object.entries(cfg.provider || {}))
      for (const [id, meta] of Object.entries(p?.models || {})) register(provider, id, meta)
  }
  if (spec?.exe)
    try {
      const { stdout } = await execute(spec.exe, [...(spec.prefix || []), 'models'], {
        cwd: os.tmpdir(),
        encoding: 'utf8',
        windowsHide: true,
        timeout: 9000,
        env: {
          ...localEnvironment(spec),
          OPENCODE_DISABLE_AUTOUPDATE: '1',
          OPENCODE_DISABLE_MODELS_FETCH: '1',
          OPENCODE_DISABLE_DEFAULT_PLUGINS: '1',
        },
      })
      for (const line of stdout.split(/\r?\n/)) {
        const [p, ...rest] = line.trim().split('/')
        register(p, rest.join('/'))
      }
    } catch {}
  return [base, ...map.values()]
}
async function dshEntries(spec: Executable | null) {
  const base = entry('default', 'DSH · headless')
  const headless = [base]
  const desktop: LocalModel[] = []
  const settings = desktopSettings()
  if (settings) {
    const { selected, providers } = settings
    for (const [provider, p] of providers) {
      if (!providerName(provider) || !Array.isArray(p.models)) continue
      const active = provider === selected?.provider && modelName(selected.model)
      const row = entry('desktop:' + provider, 'DSH · ' + provider, active ? selected.model : '', {
        provider,
        profile: 'desktop',
        required: !active,
      })
      for (const m of p.models)
        add(row, m?.id, undefined, media(m?.input ?? p.defaultInput, m?.contextWindow))
      add(row, row.base)
      if (active) desktop.unshift(row)
      else if (row.models.length) desktop.push(row)
    }
  }

  if (spec?.exe) {
    let dir: string | undefined
    try {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bullbear-catalog-'))
      const runtime = dshRuntime(dir)
      const { stdout } = await execute(
        spec.exe,
        [
          ...(spec.prefix || []),
          '--profile',
          'headless',
          ...runtime.patches.flatMap((file) => ['--patch', file]),
          '--dump-config',
        ],
        {
          cwd: dir,
          encoding: 'utf8',
          env: { ...localEnvironment(spec), DSH_HOME: runtime.home },
          windowsHide: true,
          maxBuffer: 3e6,
          timeout: 7000,
        }
      )
      const { selected, providers } = harnessSettings(stdout)
      if (modelName(selected?.model)) base.base = selected.model
      if (providerName(selected?.provider)) {
        base.provider = selected.provider
        base.label = 'DSH · ' + (desktop.length ? 'headless · ' : '') + selected.provider
        add(base, base.base)
      }
      for (const [provider, p] of providers) {
        if (!providerName(provider)) continue
        const label = 'DSH · ' + (desktop.length ? 'headless · ' : '') + provider
        const item =
          base.provider === provider
            ? base
            : entry('provider:' + provider, label, '', { provider, required: true })
        if (Array.isArray(p.models)) for (const x of p.models) add(item, x?.id)
        if (item !== base) headless.push(item)
      }
    } catch {
      // A CLI probe failure is independent of the desktop provider list.
    } finally {
      if (dir) await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 3 }).catch(() => {})
    }
  }
  // Preserve the original headless IDs so existing chats never change provider implicitly.
  return desktop[0]?.base ? [...desktop, ...headless] : [...headless, ...desktop]
}

// Only the selected native account is queried. The UI receives limits, never login data.
function inspectAccount(spec: Executable | null, cfg: LocalModel): Promise<Subscription> {
  if (!spec?.exe || !cfg.native) throw Error('此配置不支持 Codex 订阅查询')
  const env = { ...localEnvironment(spec), CODEX_HOME: cfg.home }
  Object.assign(env, routeFor(process.env).options)
  const runtime = prepareCodex(env, cfg)
  const args = [
    ...(cfg.profile && !runtime ? ['--profile', cfg.profile] : []),
    'app-server',
    '--disable',
    'apps',
    '--disable',
    'plugins',
  ]
  return new Promise((resolve, reject) => {
    const child = spawn(spec.exe, args, {
      env,
      cwd: os.tmpdir(),
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    let startupFailure = ''
    createInterface({ input: child.stderr }).on('line', (line) => {
      startupFailure = codexStartupError(line) || startupFailure
    })
    const output: Subscription = { models: [], plan: '', limits: [] }
    let ended = false,
      models = false,
      account = false
    const end = () => {
      if (ended) return
      ended = true
      clearTimeout(timer)
      child.stdin.end()
      if (child.exitCode === null) child.kill()
      if (!output.plan && !output.models.length && !output.limits.length)
        reject(Error(startupFailure || '暂时无法读取 Codex 账号，请检查 CLI 登录和网络'))
      else resolve(output)
    }
    const timer = setTimeout(end, 17000)
    const send = (id: number | undefined, method: string, params: object) =>
      child.stdin.write(JSON.stringify({ id, method, params }) + '\n')
    child.stdin.on('error', end)
    child.once('close', () => runtime?.close())
    child.once('error', end)
    child.on('close', end)
    createInterface({ input: child.stdout }).on('line', (s) => {
      if (ended) return
      let m: AccountReply
      try {
        m = JSON.parse(s)
      } catch {
        return
      }
      const r = m.result
      if (m.id === 1) {
        if (m.error) return end()
        send(undefined, 'initialized', {})
        try {
          const login = runtime?.login()
          if (login) return send(6, 'account/login/start', login)
        } catch {
          return end()
        }
      }
      if (m.id === 1 || m.id === 6) {
        if (m.error) return end()
        send(2, 'model/list', { limit: 100 })
        send(3, 'account/read', { refreshToken: false })
      } else if (m.id === 2) {
        for (const x of r?.data || []) {
          if (x.hidden) continue
          const model = x.id || x.model
          if (x.isDefault && modelName(model)) output.defaultModel = model
          add(output, model, x.supportedReasoningEfforts, {
            ...media(x.inputModalities),
            ...capabilities(
              x.serviceTiers,
              x.additionalSpeedTiers,
              x.defaultReasoningEffort,
              x.defaultServiceTier
            ),
          })
        }
        models = true
      } else if (m.id === 3) {
        const a = r?.account
        if (a?.type === 'chatgpt') {
          output.plan = String(a.planType || 'ChatGPT').slice(0, 45)
          send(4, 'account/rateLimits/read', {})
        } else {
          output.plan = a ? 'API / 其他' : '未登录'
          account = true
        }
      } else if (m.id === 4) {
        const b = r?.rateLimitsByLimitId?.codex || r?.rateLimits
        for (const w of [b?.primary, b?.secondary])
          if (w && Number.isFinite(w.usedPercent)) {
            output.limits.push({ used: w.usedPercent, minutes: w.windowDurationMins, reset: w.resetsAt })
          }
        account = true
      }
      if (models && account) end()
    })
    send(1, 'initialize', {
      clientInfo: { name: 'bullbear', title: 'BullBear', version },
      ...(runtime ? { capabilities: { experimentalApi: true } } : {}),
    })
  })
}
function safeRow(r: LocalModel): ModelRow {
  const {
    id,
    label,
    models,
    base,
    required,
    native,
    plan,
    limits,
    checkedAt,
    configuredEffort,
    configuredTier,
  } = r
  return {
    id,
    label,
    models,
    base,
    required,
    native,
    plan,
    limits,
    checkedAt,
    configuredEffort,
    configuredTier,
  }
}
function catalog(installed: Installed, accounts: Project[]) {
  const cache = new Map<Engine, Promise<LocalModel[]>>(),
    pending = new Map<string, Promise<void>>()
  function rows(engine: Engine) {
    let current = cache.get(engine)
    if (!current) {
      const load =
        engine === 'Codex'
          ? codexEntries(accounts)
          : engine === 'OpenCode'
            ? openCodeEntries(installed.OpenCode)
            : dshEntries(installed.DSH)
      current = Promise.resolve(load)
      cache.set(engine, current)
    }
    return current
  }
  return {
    clear(engine: Engine) {
      cache.delete(engine)
    },
    async list(engine: Engine) {
      return (await rows(engine)).map(safeRow)
    },
    async refresh(id: string) {
      const target = (await rows('Codex')).find((r) => r.id === id)
      if (!target?.native) throw Error('配置不可用')
      if (!pending.has(id)) {
        pending.set(
          id,
          inspectAccount(installed.Codex, target)
            .then((data) => {
              if (data.models.length) target.models = data.models
              if (!target.base && data.defaultModel) target.base = data.defaultModel
              target.plan = data.plan
              target.limits = data.limits
              target.checkedAt = Date.now()
            })
            .finally(() => pending.delete(id))
        )
      }
      await pending.get(id)
      return safeRow(target)
    },
    async select(engine: Engine, id = 'default', model = '', serviceTier?: ServiceTier): Promise<Config> {
      if (model !== '' && !modelName(model)) throw Error('请输入有效的模型 ID')
      if (serviceTier && engine !== 'Codex') throw Error('当前引擎不支持 Codex 快速模式')
      if (id === 'default' && !model && engine === 'OpenCode')
        return { id, label: engine + ' 默认配置', model: '' }
      const r = (await rows(engine)).find((x) => x.id === id)
      if (!r) throw Error('找不到选中的配置，请重新选择')
      if (!model && r.required) throw Error('请选择模型或输入模型 ID')
      if (model && engine === 'DSH' && !r.provider) throw Error('DSH 未返回可用的默认供应商')
      const { label, base, profile, provider, home } = r
      const selected = r.models.find((m) => m.id === (model || base))
      if (serviceTier && !selected?.fast) throw Error('当前模型未提供快速模式，请刷新模型列表')
      return {
        id,
        label,
        base,
        model,
        profile,
        provider,
        home,
        serviceTier,
        configuredTier: selected?.fast ? (r.configuredTier ?? selected.defaultTier ?? 'default') : undefined,
        configuredEffort: r.configuredEffort || selected?.defaultEffort,
      }
    },
  }
}
export { catalog, modelName, codexHome, inspectAccount, codexEntries }
