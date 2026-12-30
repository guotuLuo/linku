import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { createHash, randomUUID } from 'node:crypto'
import * as toml from 'smol-toml'
import type { Config, SessionOptions } from './types'

// A child of the Windows launcher may be able to read a profile but not create
// Codex's SQLite databases and temporary files. access(W_OK) misses this case.
export function writableHome(home: string) {
  const file = path.join(home, '.bullbear-check-' + randomUUID())
  try {
    const fd = fs.openSync(file, 'wx', 0o600)
    fs.closeSync(fd)
    fs.unlinkSync(file)
    return true
  } catch {
    return false
  }
}

type Login =
  | { type: 'chatgptAuthTokens'; accessToken: string; chatgptAccountId: string }
  | { type: 'apiKey'; apiKey: string }
export interface CodexRuntime {
  login: () => Login | undefined
  close: () => Promise<void>
}

// External authentication is an App Server stdio exchange. No login files,
// refresh tokens or user histories are staged in the new CODEX_HOME.
function loginFor(home: string): Login | undefined {
  const file = path.join(home, 'auth.json')
  if (!fs.existsSync(file)) return
  const stat = fs.lstatSync(file)
  if (!stat.isFile() || stat.size > 1024 * 1024) throw Error('账号文件不可用')
  const data = JSON.parse(fs.readFileSync(file, 'utf8'))
  if (typeof data?.tokens?.access_token === 'string' && typeof data.tokens.account_id === 'string')
    return {
      type: 'chatgptAuthTokens',
      accessToken: data.tokens.access_token,
      chatgptAccountId: data.tokens.account_id,
    }
  if (typeof data?.OPENAI_API_KEY === 'string' && data.OPENAI_API_KEY)
    return { type: 'apiKey', apiKey: data.OPENAI_API_KEY }
}

function settings(home: string, name: string) {
  const file = path.join(home, name)
  if (!fs.existsSync(file)) return {}
  const stat = fs.lstatSync(file)
  if (!stat.isFile() || stat.size > 4_000_000) throw Error('配置文件不可用')
  return toml.parse(fs.readFileSync(file, 'utf8'))
}

export function sessionScope(home: string, cfg: Partial<Config>) {
  const dir = path.resolve(home)
  return createHash('sha256')
    .update(
      JSON.stringify([
        process.platform === 'win32' ? dir.toLowerCase() : dir,
        cfg.id,
        cfg.profile,
        cfg.provider || 'openai',
      ])
    )
    .digest('hex')
}

export function privateDirectory(parent: string, name: string) {
  const dir = path.join(parent, name)
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  if (!fs.lstatSync(dir).isDirectory()) throw Error('工作台目录不可用')
  return dir
}

export function chatDirectory(store: string) {
  return privateDirectory(store, 'codex-chat')
}

export function prepareCodex(
  env: NodeJS.ProcessEnv,
  cfg: Partial<Config>,
  session?: SessionOptions
): CodexRuntime | undefined {
  const home = cfg.home || env.CODEX_HOME || path.join(os.homedir(), '.codex')
  const prior = session?.existing
  const scope = sessionScope(home, cfg)
  if (prior && prior.scope !== scope) throw Error('Codex 账号目录或配置已改变，请切回原配置或新建会话。')
  if (session?.linkOnly) {
    if (!prior || !writableHome(home))
      throw Error('无法写入本机 Codex，请退出后用「BullBear 工作台」快捷方式打开。')
    return
  }
  if (prior?.storage !== 'local') {
    if (process.platform !== 'win32' || (!process.env.BULLBEAR_DATA && !session) || writableHome(home)) return
    if (prior) throw Error('原 Codex 会话目录当前不可写，请恢复该目录的写入权限后继续。')
  }
  if (!session) return isolatedCodex(env, home, cfg, os.tmpdir())
  const root = privateDirectory(session.store, 'codex-sessions')
  return isolatedCodex(env, home, cfg, root, scope)
}

export function isolatedCodex(
  env: NodeJS.ProcessEnv,
  home: string,
  cfg: Partial<Config>,
  parent: string,
  scope?: string
): CodexRuntime {
  if (scope !== undefined && !/^[0-9a-f]{64}$/.test(scope)) throw Error('会话目录无效')
  const dir = scope ? privateDirectory(parent, scope) : fs.mkdtempSync(path.join(parent, 'bullbear-codex-'))
  const close = async () => {
    if (!scope)
      await fs.promises
        .rm(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 })
        .catch(() => {})
  }
  try {
    if (cfg.profile && !/^[\w.-]+$/.test(cfg.profile)) throw Error('配置名称无效')
    const config = {
      ...settings(home, 'config.toml'),
      ...(cfg.profile ? settings(home, cfg.profile + '.config.toml') : {}),
    }
    const provider = cfg.provider || config.model_provider || 'openai'
    if (typeof provider !== 'string') throw Error('供应商无效')
    const isolated: Record<string, unknown> = {
      cli_auth_credentials_store: 'ephemeral',
      check_for_update_on_startup: false,
      analytics: { enabled: false },
      model_provider: provider,
    }
    for (const key of [
      'model',
      'model_reasoning_effort',
      'service_tier',
      'forced_login_method',
      'forced_chatgpt_workspace_id',
      'windows',
      'sandbox_workspace_write',
      'approval_policy',
      'sandbox_mode',
      'model_context_window',
      'model_auto_compact_token_limit',
    ]) {
      if (config[key] !== undefined) isolated[key] = config[key]
    }
    if (provider !== 'openai') {
      const providers = config.model_providers as Record<string, Record<string, unknown>> | undefined
      const selected = providers?.[provider]
      if (selected) {
        const url = typeof selected.base_url === 'string' ? new URL(selected.base_url) : undefined
        if (
          selected.experimental_bearer_token ||
          selected.http_headers ||
          selected.auth ||
          url?.username ||
          url?.password ||
          url?.search ||
          url?.hash ||
          selected.query_params
        )
          throw Error('请使用环境变量配置供应商密钥')
        const route: Record<string, unknown> = {}
        for (const key of [
          'name',
          'base_url',
          'env_key',
          'wire_api',
          'env_http_headers',
          'request_max_retries',
          'stream_max_retries',
          'stream_idle_timeout_ms',
          'supports_websockets',
          'requires_openai_auth',
        ]) {
          if (selected[key] !== undefined) route[key] = selected[key]
        }
        isolated.model_providers = { [provider]: route }
      }
    }
    // Readers in simultaneous sessions must never observe a truncated config.
    const temp = path.join(dir, randomUUID() + '.tmp')
    fs.writeFileSync(temp, toml.stringify(isolated), { flag: 'wx', mode: 0o600 })
    try {
      fs.renameSync(temp, path.join(dir, 'config.toml'))
    } finally {
      fs.rmSync(temp, { force: true })
    }
    env.CODEX_HOME = dir
    env.CODEX_SQLITE_HOME = dir
    return { login: () => (provider === 'openai' ? loginFor(home) : undefined), close }
  } catch {
    void close()
    throw Error('Codex 原目录不可写，无法载入所选配置。请检查账号目录或使用环境变量配置供应商密钥。')
  }
}
