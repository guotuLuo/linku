import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { usage, toolEvent } from './workspace'

import type { Network } from '../shared/contracts'
import type { Connection, Progress } from './types'
import type { AgentItem, TokenCounts } from './workspace'

// Only a currently enabled, local Windows forwarder can be adopted automatically.
// Explicit CLI proxy variables and bypass lists are left in control.
function windowsProxy(config: string) {
  if (!/^\s*ProxyEnable\s+REG_DWORD\s+0x0*1\s*$/im.test(config)) return null
  const value = config.match(/^\s*ProxyServer\s+REG_SZ\s+([^\r\n]+)$/im)?.[1].trim()
  if (!value) return null
  const item = value.includes('=')
    ? value
        .split(';')
        .find((v) => /^\s*https\s*=/i.test(v))
        ?.split('=')[1]
    : value
  const parts = item?.trim().match(/^(?:(https?):\/\/)?(localhost|127\.0\.0\.1|\[::1\]):(\d{1,5})$/i)
  if (!parts || +parts[3] === 0 || +parts[3] > 65535) return null
  const skip = config.match(/^\s*ProxyOverride\s+REG_SZ\s+([^\r\n]+)$/im)?.[1] || ''
  const bypass = skip
    .split(';')
    .map((s) => s.trim().replace(/^\*\./, '.'))
    .filter((s) => s && /^[\w.:-]+$/.test(s))
  return { url: (parts[1] || 'http') + '://' + parts[2] + ':' + parts[3], bypass }
}
function readProxy() {
  if (process.platform !== 'win32') return ''
  try {
    const reg = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'reg.exe')
    return execFileSync(
      reg,
      ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'],
      { windowsHide: true, timeout: 1400, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
    )
  } catch {
    return ''
  }
}
function routeFor(env: NodeJS.ProcessEnv, read = readProxy): Connection {
  const vars = Object.fromEntries(Object.entries(env).map(([k, v]) => [k.toUpperCase(), v]))
  if (vars.HTTPS_PROXY || vars.ALL_PROXY || vars.HTTP_PROXY) return { name: 'env' }
  if (vars.BULLBEAR_CODEX_PROXY === 'off') return { name: 'default' }
  const proxy = windowsProxy(read())
  if (!proxy) return { name: 'default' }
  const noProxy = [vars.NO_PROXY, 'localhost', '127.0.0.1', '::1', ...proxy.bypass].filter(Boolean).join(',')
  return { name: 'windows', options: { HTTPS_PROXY: proxy.url, NO_PROXY: noProxy } }
}
// Codex can authenticate yet fail before the first JSON event when Windows refuses
// read/write access to state files. Do not show paths, stderr, or account identifiers.
export function codexStartupError(text: string) {
  const denied = /os error (?:5|13)\b|access (?:is )?denied|permission denied|拒绝访问|EACCES|EPERM/i.test(
    text
  )
  if (!denied) return ''
  if (
    !/failed to initialize (?:in-process app-server client|(?:sqlite )?state runtime)|installation_id|^error:\s*(?:拒绝访问|access (?:is )?denied|permission denied)/i.test(
      text
    )
  )
    return ''
  return 'Codex 无法写入本机运行目录，请检查工作台数据目录和所选账号的目录权限。'
}
function describeFailure(text: string, network?: Network) {
  const startup = codexStartupError(text)
  if (startup) return startup
  if (
    /rate.limit|quota|usage limit|too many requests|status (?:code )?429|\b429 Too Many Requests/i.test(text)
  )
    return 'Codex 请求过于频繁或额度已用尽。请检查用量，稍后再试。'
  if (
    /invalid_api_key|auth(?:entication)? (?:required|failed)|not logged in|unauthorized|token_expired|(?:status|HTTP)\D{0,12}401|401 unauthorized|please (?:log|sign) in|refresh token/i.test(
      text
    )
  )
    return 'Codex 登录已失效。请在本机终端运行 codex login，登录后重试。'
  if (
    /unsupported.*(model|effort)|(model|effort).*(unsupported|not supported|does not exist)|model_not_found/i.test(
      text
    )
  )
    return '当前模型或推理强度不可用。请改用“跟随配置”，或检查 Codex 的默认模型。'
  if (/403 forbidden|access denied|status\D{0,8}403|permission denied/i.test(text))
    return 'Codex 拒绝了请求。请检查账号权限、模型和网络策略。'
  if (/certificate|tls handshake|SSL error/i.test(text))
    return 'Codex 无法验证服务证书。请检查网络或代理的证书设置。'
  if (/unexpected argument|unknown (?:flag|feature)|unrecognized option/i.test(text))
    return 'Codex CLI 版本不兼容。请更新本机 Codex 后重试。'
  if (
    /reconnecting|timeout|timed out|error sending request|network|connection (?:refused|failed|closed|reset)|disconnected|could not connect|proxy error|failed to connect|dns|unreachable|connect error/i.test(
      text
    )
  )
    return network === 'windows'
      ? 'Codex 连接超时或中断。已使用 Windows 本地代理，请检查代理是否在线后重试。'
      : network === 'env'
        ? 'Codex 无法连接模型。请检查当前环境中的代理设置后重试。'
        : 'Codex 无法连接模型。请检查网络和本机代理设置后重试。'
  return ''
}

// No raw errors, provider URLs, tool activity, or private reasoning cross into the UI.
function codexEvents(
  network: Network | undefined,
  progress: Progress,
  complete: (s: string) => void,
  fail: (s: string) => void
) {
  let pending = '',
    last = '',
    ended = false,
    failure = '',
    attempt = 0
  function retry(n: number, max: number) {
    if (n <= attempt || ended) return
    attempt = n
    progress({ phase: 'retry', attempt: n, max })
    if (n >= 3) fail(describeFailure('reconnecting', network))
  }
  function diagnostic(line: string) {
    const m =
      line.match(/reconnecting\D*(\d+)\s*\/\s*(\d+)/i) ||
      line.match(/retrying response stream.*?\bretries=(\d+)\s+max_retries=(\d+)/i)
    if (m) retry(+m[1], +m[2])
    if (!/mcp|marketplace|rmcp|telemetry|shell_snapshot/i.test(line))
      failure = describeFailure(line, network) || failure
  }
  function parse(line: string) {
    let x: {
      type: string
      item?: AgentItem
      message?: string
      error?: { message?: string }
      usage?: TokenCounts
    }
    try {
      x = JSON.parse(line)
    } catch {
      return
    }
    if (ended) return
    if (x.type === 'thread.started') progress({ phase: 'connected' })
    if (x.type === 'turn.started') progress({ phase: 'thinking' })
    if (x.type === 'item.started' || x.type === 'item.completed' || x.type === 'item.updated') {
      const tool = toolEvent(x.item, x.type === 'item.started')
      if (tool) progress({ phase: tool.status === 'busy' ? 'tool' : 'thinking', tool })
    }
    if (x.type === 'item.completed' && x.item?.type === 'agent_message' && typeof x.item.text === 'string') {
      last = x.item.text.trim()
      progress({ phase: 'formatting' })
    }
    if (x.type === 'error') diagnostic(String(x.message || x.error?.message || ''))
    if (x.type === 'turn.failed') {
      ended = true
      failure = describeFailure(String(x.error?.message || ''), network) || failure
      fail(failure || 'Codex 未能完成请求。请检查登录与模型设置后重试。')
    }
    if (x.type === 'turn.completed') {
      ended = true
      if (x.usage) progress({ usage: usage(x.usage) })
      if (last) complete(last)
    }
  }
  return {
    data(s: string) {
      pending += s
      const lines = pending.split(/\r?\n/)
      pending = lines.pop() || ''
      for (const line of lines) parse(line)
    },
    finish() {
      if (pending) parse(pending)
      return failure
    },
    diagnostic,
  }
}
export { windowsProxy, routeFor, codexEvents, describeFailure }
