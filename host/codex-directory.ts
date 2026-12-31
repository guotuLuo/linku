import fs from 'node:fs'
import path from 'node:path'
import { parseEnv } from 'node:util'

export interface CodexProvider {
  base_url?: string
  model_catalog_url?: string
  env_key?: string
  experimental_bearer_token?: string
  requires_openai_auth?: boolean
  auth?: unknown
  gateway_oauth?: unknown
  query_params?: Record<string, string>
  http_headers?: Record<string, string>
  env_http_headers?: Record<string, string>
}

export interface ProviderModel {
  id?: string
  slug?: string
  model?: string
  hidden?: boolean
  visibility?: string
  supported_reasoning_levels?: unknown
  supportedReasoningEfforts?: unknown
  context_window?: unknown
  input_modalities?: unknown
  service_tiers?: unknown
  additional_speed_tiers?: unknown
  default_reasoning_level?: unknown
  default_service_tier?: unknown
}

type Payload = { data?: unknown; models?: unknown; has_more?: boolean; last_id?: unknown }
type Settings = {
  model_provider?: string
  openai_base_url?: string
  model_providers?: Record<string, CodexProvider>
}

// Only user-level configuration selected by the desktop is consulted. Do not
// load shell scripts, run auth commands, or use a project's .env/config.toml.
function local(home: string, file: string, parse: (text: string) => unknown) {
  try {
    const name = path.join(home, file)
    const info = fs.statSync(name)
    if (info.isFile() && info.size <= 1024 * 1024) {
      const data = parse(fs.readFileSync(name, 'utf8').replace(/^\uFEFF/, ''))
      if (data && typeof data === 'object') return data as Record<string, unknown>
    }
  } catch {}
  return {}
}

function nonempty(value: unknown) {
  return typeof value === 'string' ? value.trim() : ''
}
function apiKey(home: string) {
  const auth = local(home, 'auth.json', JSON.parse)
  // ChatGPT tokens, gateway tokens and refresh credentials never belong in a
  // request to an OpenAI-compatible /models endpoint.
  if (auth.tokens || (auth.auth_mode && !['apikey', 'api_key'].includes(String(auth.auth_mode)))) return ''
  return nonempty(auth.OPENAI_API_KEY)
}

function variable(name: string, env: NodeJS.ProcessEnv, dot: Record<string, unknown>) {
  if (!/^[a-z_][a-z0-9_]*$/i.test(name) || /^(BULLBEAR|LINKU)_/i.test(name)) return ''
  return nonempty(env[name]) || nonempty(dot[name])
}

export function directoryKind(config: Settings, home: string, env = process.env) {
  if (config.model_provider && config.model_provider !== 'openai') {
    const provider = config.model_providers?.[config.model_provider]
    if (provider?.base_url) return 'api'
    return undefined
  }
  const key = apiKey(home)
  if (key) return 'api'
  if (local(home, 'auth.json', JSON.parse).tokens) return 'codex'
  if (
    config.openai_base_url ||
    env.OPENAI_BASE_URL ||
    env.OPENAI_API_KEY ||
    variable('OPENAI_API_KEY', env, local(home, '.env', parseEnv))
  )
    return 'api'
  return 'codex'
}

function endpoint(value?: string) {
  let url: URL
  try {
    url = new URL(value ?? '')
  } catch {
    throw Error('模型地址无效，请检查 Codex 配置')
  }
  if (
    url.username ||
    url.password ||
    url.hash ||
    (url.protocol !== 'https:' &&
      !(url.protocol === 'http:' && ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname)))
  )
    throw Error('模型列表仅支持 HTTPS 或本机地址')
  return url
}

function prepare(config: Settings, home: string, env: NodeJS.ProcessEnv) {
  const builtin = !config.model_provider || config.model_provider === 'openai'
  const provider: CodexProvider = builtin
    ? {
        base_url:
          config.openai_base_url || (!apiKey(home) && env.OPENAI_BASE_URL) || 'https://api.openai.com/v1',
      }
    : (config.model_providers?.[config.model_provider!] ?? {})
  const base = endpoint(provider.base_url)
  const url = provider.model_catalog_url ? endpoint(provider.model_catalog_url) : new URL(base)
  if (url.origin !== base.origin) throw Error('模型目录须与供应商地址同源')
  if (!provider.model_catalog_url) url.pathname = url.pathname.replace(/\/+$/, '') + '/models'
  if (provider.auth || provider.gateway_oauth) throw Error('此配置使用独立认证，请用本机模型目录或输入模型 ID')
  const dot = local(home, '.env', parseEnv)
  const read = (name: string) => variable(name, env, dot)
  const headers = new Headers({ accept: 'application/json' })
  const header = (name: string, value: string) => {
    if (
      !value ||
      !/^[a-z0-9_-]+$/i.test(name) ||
      /^(?:host|connection|transfer-encoding|content-length|cookie|proxy-.*|sec-.*|origin|referer)$/i.test(name)
    )
      throw Error('请检查供应商请求头和环境变量')
    try {
      headers.set(name, value)
    } catch {
      throw Error('供应商请求头格式无效')
    }
  }
  for (const [key, value] of Object.entries(provider.query_params || {})) {
    if (typeof value === 'string') url.searchParams.set(key, value)
  }
  for (const [key, value] of Object.entries(provider.http_headers || {})) header(key, nonempty(value))
  for (const [key, name] of Object.entries(provider.env_http_headers || {})) header(key, read(name))
  if (!headers.has('authorization')) {
    let key = nonempty(provider.experimental_bearer_token)
    if (provider.env_key) {
      key = read(provider.env_key)
      if (!key && provider.env_key === 'OPENAI_API_KEY' && provider.requires_openai_auth) key = apiKey(home)
      if (!key) throw Error('未读取到供应商密钥。请检查 env_key 和 Codex 主目录的 .env')
    } else if (!key && (builtin || provider.requires_openai_auth)) {
      key = apiKey(home) || (builtin ? read('OPENAI_API_KEY') : '')
      if (!key) throw Error('未读取到当前配置的 API 密钥，请检查 Codex 登录方式')
    }
    if (key) header('Authorization', 'Bearer ' + key)
  }
  return { url, headers, tryV1: !provider.model_catalog_url && url.pathname === '/models' }
}

export type FetchDirectory = (url: string, options: RequestInit) => Promise<Response>

async function payload(response: Response, maxBytes: number) {
  if (!response.body) throw Error('供应商未返回模型列表')
  const reader = response.body.getReader()
  const parts: Uint8Array[] = []
  let bytes = 0
  for (;;) {
    const { done, value } = await reader.read().catch(() => {
      throw Error('读取模型列表中断，请重试')
    })
    if (done) break
    if ((bytes += value.byteLength) > maxBytes) {
      await reader.cancel().catch(() => {})
      throw Error('模型目录过大，请使用本机模型目录')
    }
    parts.push(value)
  }
  try {
    const data: Payload | unknown[] = JSON.parse(Buffer.concat(parts).toString('utf8'))
    const list = Array.isArray(data) ? data : (data.data ?? data.models)
    if (!Array.isArray(list)) throw Error()
    return { bytes, list, next: !Array.isArray(data) && data.has_more ? data.last_id : undefined }
  } catch {
    throw Error('供应商没有返回兼容的模型列表，可直接输入模型 ID')
  }
}

export async function readDirectory(
  config: Settings,
  home: string,
  env: NodeJS.ProcessEnv,
  request: FetchDirectory = fetch
) {
  const { url, headers, tryV1 } = prepare(config, home, env)
  const signal = AbortSignal.timeout(10000)
  const seen = new Set<string>()
  const output: ProviderModel[] = []
  let remaining = 8 * 1024 * 1024
  let fallback = tryV1
  for (;;) {
    let response: Response
    try {
      response = await request(url.href, {
        method: 'GET',
        headers,
        signal,
        redirect: 'error',
        credentials: 'omit',
        cache: 'no-store',
      })
    } catch {
      throw Error(signal.aborted ? '查询模型超时，请重试' : '无法连接模型服务，请检查网络、代理和 API 地址')
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {})
      if (fallback && [404, 405].includes(response.status)) {
        url.pathname = '/v1/models'
        fallback = false
        continue
      }
      if ([401, 403].includes(response.status)) throw Error('模型列表访问被拒绝，请检查当前密钥和模型权限')
      if ([404, 405].includes(response.status)) throw Error('供应商未开放模型列表，可直接输入模型 ID')
      if (response.status === 429) throw Error('模型查询过于频繁，请稍后刷新')
      throw Error('模型服务暂不可用（HTTP ' + response.status + '）')
    }
    fallback = false
    const { bytes, list, next } = await payload(response, remaining)
    remaining -= bytes
    for (const value of list) {
      if (output.length >= 5000) throw Error('模型数量过多，请使用本机模型目录')
      if (typeof value === 'string') output.push({ id: value })
      else if (value && typeof value === 'object') output.push(value)
    }
    if (next === undefined) return output
    if (typeof next !== 'string' || next.length > 256 || seen.has(next) || seen.size >= 50)
      throw Error('供应商返回的模型分页无效')
    seen.add(next)
    url.searchParams.set('after', next)
  }
}
