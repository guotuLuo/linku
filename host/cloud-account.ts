import type { Session } from '@supabase/auth-js'
import { createHash, randomUUID, randomBytes } from 'node:crypto'
import http from 'node:http'
import { listenLocal } from './loopback'
import fs from 'node:fs'
import path from 'node:path'
import type { Vault } from './phone'
import type { Listing } from './phone-directory'
import type { CloudRevision, Provider } from '../shared/account'
import { profileError, profileLimit } from './portable-profile'

type DesktopFetch = (url: string, init: RequestInit) => Promise<Response>
export interface DesktopAccount {
  open: (url: string) => Promise<void>
  request: DesktopFetch
  choose: (save: boolean) => Promise<string | null>
}
type Login = {
  id: string
  provider: Provider
  email: string
  access: string
  refresh: string
  expires: number
}
type Config = { origin: string; key: string; providers: Provider[]; login?: Login }
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i
const providers: Provider[] = ['google', 'apple']
function valid(origin: string, key: string) {
  return (
    typeof origin === 'string' &&
    /^https:\/\/[a-z0-9][a-z0-9-]{5,60}\.supabase\.co$/.test(origin) &&
    typeof key === 'string' &&
    /^sb_publishable_[\w-]{15,200}$/.test(key)
  )
}

// A one-use loopback listener is independent of the workspace API and exists
// only while the user is signing in. The SDK keeps the PKCE verifier in RAM.
async function withCallback(signal: AbortSignal, begin: (url: string) => Promise<void>) {
  const route = '/linku/' + randomBytes(24).toString('hex')
  const server = http.createServer()
  server.requestTimeout = 10000
  server.headersTimeout = 7000
  server.maxConnections = 6
  try {
    const host = '127.0.0.1:' + (await listenLocal(server))
    const origin = 'http://' + host
    return await new Promise<string>((resolve, reject) => {
      let finished = false
      const finish = (code?: string) => {
        if (finished) return
        finished = true
        clearTimeout(timeout)
        signal.removeEventListener('abort', abort)
        if (code) resolve(code)
        else reject(Error('login interrupted'))
      }
      const abort = () => finish()
      const timeout = setTimeout(abort, 180000)
      if (signal.aborted) return abort()
      signal.addEventListener('abort', abort, { once: true })
      server.on('request', (req, res) => {
        let url: URL
        try {
          url = new URL(req.url || '', origin)
        } catch {
          res.writeHead(400).end()
          return
        }
        if (
          finished ||
          req.method !== 'GET' ||
          req.headers.host !== host ||
          url.origin !== origin ||
          url.pathname !== route
        ) {
          res.writeHead(404).end()
          return
        }
        const code = url.searchParams.get('code') || ''
        const ok =
          /^[a-zA-Z0-9_.~-]{6,2048}$/.test(code) &&
          url.searchParams.getAll('code').length === 1 &&
          !url.searchParams.has('error')
        res.writeHead(ok ? 200 : 400, {
          'Content-Type': 'text/plain; charset=UTF-8',
          'Cache-Control': 'no-store',
          'Referrer-Policy': 'no-referrer',
          'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
          'X-Content-Type-Options': 'nosniff',
          Connection: 'close',
        })
        res.end(ok ? '已返回 linku，请回到工作台查看登录结果。' : '登录未完成，请回到 linku 重试。', () =>
          finish(ok ? code : undefined)
        )
      })
      begin(origin + route).catch(abort)
    })
  } finally {
    server.close()
    server.closeAllConnections()
  }
}

export class CloudAccount {
  private file: string
  private config?: Config
  private active?: AbortController
  private unreadable = false
  private phoneLogins = new Map<
    string,
    {
      owner: string
      ticket: string
      expires: number
      auth: Awaited<ReturnType<CloudAccount['auth']>>
      timer: NodeJS.Timeout
    }
  >()
  constructor(
    dir: string,
    private vault: Vault,
    private desktop: DesktopAccount
  ) {
    this.file = path.join(dir, 'account.bin')
    if (!fs.existsSync(this.file)) return
    try {
      const info = fs.lstatSync(this.file)
      if (!info.isFile() || info.size > 131072) throw Error()
      const data: Config = JSON.parse(vault.decryptString(fs.readFileSync(this.file)))
      if (
        !valid(data.origin, data.key) ||
        !Array.isArray(data.providers) ||
        (data.login && !uuid.test(data.login.id))
      )
        throw Error()
      this.config = data
    } catch {
      this.unreadable = true
    }
  }
  private persist(next?: Config) {
    if (!next) fs.rmSync(this.file, { force: true })
    else {
      const encrypted = this.vault.encryptString(JSON.stringify(next))
      const tmp = this.file + '.' + randomUUID()
      try {
        fs.writeFileSync(tmp, encrypted, { mode: 0o600, flag: 'wx', flush: true })
        fs.renameSync(tmp, this.file)
      } finally {
        fs.rmSync(tmp, { force: true })
      }
    }
    this.config = next
    this.unreadable = false
  }
  status() {
    const c = this.config
    return {
      service: c?.origin,
      providers: c?.providers,
      identity: c?.login ? { email: c.login.email, provider: c.login.provider } : undefined,
      ...(this.unreadable ? { message: '本机无法解锁登录状态，请重新连接账号服务。' } : {}),
    }
  }
  cancel() {
    this.active?.abort()
    for (const id of this.phoneLogins.keys()) this.cancelPhone(id)
  }
  phoneIdentity() {
    const c = this.config
    if (!c?.login) return
    const binding = createHash('sha256')
      .update(JSON.stringify([c.origin, c.login.id]))
      .digest('hex')
    return { provider: c.login.provider, binding }
  }
  phoneService() {
    const c = this.config
    if (!c?.login) profileError('请先在电脑上登录')
    // This is the public client configuration. It confers no access.
    return ['linku-login', c.origin, c.key, c.login.provider].join('|')
  }
  async directory(op: 'publish' | 'read' | 'remove', listing: Listing, signal?: AbortSignal) {
    if (this.phoneIdentity()?.binding !== listing.owner) profileError('电脑账号已变化')
    const login = op === 'remove' ? this.config?.login : await this.authorize()
    const c = this.config
    if (!login || !c || this.phoneIdentity()?.binding !== listing.owner) profileError('请重新登录')
    const publish = op === 'publish'
    const query = new URLSearchParams({
      select: 'owner,slot,invitation,desktop_key,phone_key,relay,expires_at',
    })
    if (publish) query.set('on_conflict', 'owner,slot')
    else {
      query.set('owner', 'eq.' + login.id)
      query.set('slot', 'eq.' + listing.slot)
      query.set('invitation', 'eq.' + listing.invitation)
    }
    const response = await this.request(
      c,
      '/rest/v1/linku_phone_directory?' + query,
      {
        method: publish ? 'POST' : op === 'read' ? 'GET' : 'DELETE',
        headers: {
          authorization: 'Bearer ' + login.access,
          'Content-Type': 'application/json',
          Prefer: publish ? 'resolution=merge-duplicates,return=representation' : 'return=representation',
        },
        body: publish
          ? JSON.stringify({
              owner: login.id,
              slot: listing.slot,
              invitation: listing.invitation,
              platform:
                process.platform === 'win32' ? 'Windows' : process.platform === 'darwin' ? 'Mac' : 'Linux',
              relay: listing.relay,
              desktop_key: listing.desktopKey,
              phone_key: null,
              expires_at: new Date(Date.now() + 15 * 60000).toISOString(),
            })
          : undefined,
      },
      signal
    )
    if (!response.ok) profileError('账号设备目录不可用')
    if (op === 'remove') return
    const rows = await response.json()
    const item = Array.isArray(rows) && rows.length === 1 ? rows[0] : null
    const expires = Date.parse(item?.expires_at)
    if (
      !item ||
      item.owner !== login.id ||
      item.slot !== listing.slot ||
      item.invitation !== listing.invitation ||
      item.relay !== listing.relay ||
      item.desktop_key !== listing.desktopKey ||
      !Number.isFinite(expires) ||
      expires <= Date.now() ||
      expires > Date.now() + 20 * 60000 ||
      this.phoneIdentity()?.binding !== listing.owner
    )
      profileError('电脑目录已更新，请刷新后重试')
    return typeof item.phone_key === 'string' ? item.phone_key : undefined
  }
  cancelPhone(device: string) {
    const item = this.phoneLogins.get(device)
    if (!item) return
    clearTimeout(item.timer)
    this.phoneLogins.delete(device)
    void item.auth.dispose()
  }
  // A phone proves account ownership once, inside its existing encrypted device
  // connection. The SDK holds the PKCE verifier on this desktop. The phone never
  // receives a desktop session, a refresh token or a cloud profile.
  async beginPhone(device: string) {
    const identity = this.phoneIdentity()
    if (!identity) profileError('请先在电脑上登录')
    await this.authorize()
    const c = this.config!
    if (!c.login || this.phoneIdentity()?.binding !== identity.binding) profileError('电脑账号已变化')
    const auth = await this.auth(c)
    const redirectTo = 'linku://phone/sign-in'
    try {
      const result = await auth.signInWithOAuth({
        provider: identity.provider,
        options: { redirectTo, skipBrowserRedirect: true },
      })
      const url = new URL(result.data.url || '')
      if (
        url.origin !== c.origin ||
        url.pathname !== '/auth/v1/authorize' ||
        url.searchParams.get('redirect_to') !== redirectTo ||
        url.searchParams.get('code_challenge_method')?.toLowerCase() !== 's256' ||
        !url.searchParams.has('code_challenge') ||
        c !== this.config
      )
        throw Error()
      this.cancelPhone(device)
      const ticket = randomUUID()
      const timer = setTimeout(() => this.cancelPhone(device), 180000)
      timer.unref()
      this.phoneLogins.set(device, {
        owner: identity.binding,
        ticket,
        expires: Date.now() + 180000,
        auth,
        timer,
      })
      return { ticket, url: url.href }
    } catch {
      await auth.dispose()
      return profileError('无法发起登录，请刷新后再试')
    }
  }
  async confirmPhone(device: string, ticket?: string, code?: string) {
    const item = this.phoneLogins.get(device),
      c = this.config
    if (
      !c?.login ||
      !item ||
      ticket !== item.ticket ||
      item.expires < Date.now() ||
      item.owner !== this.phoneIdentity()?.binding ||
      typeof code !== 'string' ||
      !/^[a-zA-Z0-9_-]{8,256}$/.test(code)
    )
      profileError('登录请求已失效，请重新登录')
    clearTimeout(item.timer)
    this.phoneLogins.delete(device)
    let access: string | undefined
    try {
      const result = await item.auth.exchangeCodeForSession(code)
      access = result.data.session?.access_token
      if (result.error || !access || access === c.login.access) profileError('手机登录失败')
      await this.verify(c, result.data.session, c.login.provider, undefined, true)
      if (this.config !== c || this.phoneIdentity()?.binding !== item.owner) profileError('电脑账号已变化')
      return item.owner
    } catch {
      return profileError('未能验证为电脑上的同一账号，请检查账号和回调地址')
    } finally {
      await item.auth.dispose()
      // This browser session was only needed for identification. Never sign out
      // the existing desktop session or other devices.
      if (access && access !== c.login.access)
        void this.request(c, '/auth/v1/logout?scope=local', {
          method: 'POST',
          headers: { authorization: 'Bearer ' + access },
        }).catch(() => {})
    }
  }
  private async request(c: Config, route: string, init: RequestInit = {}, signal?: AbortSignal) {
    const url = new URL(route, c.origin)
    if (url.origin !== c.origin || !/^\/(auth|rest)\/v1\//.test(url.pathname))
      profileError('账号服务地址不匹配')
    const headers = new Headers(init.headers)
    headers.set('apikey', c.key)
    const expires = AbortSignal.timeout(13000)
    return this.desktop.request(url.href, {
      ...init,
      headers,
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      signal: signal ? AbortSignal.any([signal, expires]) : expires,
    })
  }
  private async auth(c: Config, signal?: AbortSignal) {
    const { AuthClient } = await import('@supabase/auth-js')
    return new AuthClient({
      url: c.origin + '/auth/v1',
      headers: { apikey: c.key },
      flowType: 'pkce',
      storageKey: 'linku-' + randomUUID(),
      autoRefreshToken: false,
      detectSessionInUrl: false,
      persistSession: false,
      fetch: (url, init) => this.request(c, String(url), init, signal),
    })
  }
  async connect(origin: string, key: string) {
    if (this.config?.login) profileError('请先退出当前账号')
    if (!valid(origin, key)) profileError('请输入 Supabase 项目地址和可发布密钥，不要使用服务端密钥')
    const config: Config = { origin, key, providers: [] }
    const response = await this.request(config, '/auth/v1/settings')
    if (!response.ok) profileError('未能读取登录服务，请检查项目和可发布密钥')
    const settings = await response.json()
    config.providers = providers.filter((x) => settings?.external?.[x] === true)
    if (!config.providers.length) profileError('此项目还未启用 Google 或 Apple 登录')
    this.persist(config)
  }
  private async verify(
    c: Config,
    session: Session | null,
    provider: Provider,
    signal?: AbortSignal,
    checkOnly = false
  ) {
    if (!session?.access_token || !session.refresh_token || !Number.isSafeInteger(session.expires_at))
      profileError('登录已失效，请重新登录')
    const response = await this.request(
      c,
      '/auth/v1/user',
      { headers: { authorization: 'Bearer ' + session.access_token } },
      signal
    )
    if (!response.ok) profileError('账号校验失败，请重新登录')
    const user = await response.json()
    if (
      !uuid.test(user?.id) ||
      session.user.id !== user.id ||
      (c.login && c.login.id !== user.id) ||
      !(user.app_metadata?.provider === provider || user.app_metadata?.providers?.includes(provider))
    )
      profileError('身份提供方不匹配，请重新登录')
    if (signal?.aborted) profileError('登录已取消')
    if (checkOnly) return
    const email = typeof user.email === 'string' ? user.email.slice(0, 200) : ''
    this.persist({
      ...c,
      login: {
        id: user.id,
        provider,
        email,
        access: session.access_token,
        refresh: session.refresh_token,
        expires: session.expires_at! * 1000,
      },
    })
  }
  async signIn(provider: Provider) {
    const c = this.config
    if (!c?.providers.includes(provider) || !providers.includes(provider) || c.login)
      profileError('请先配置登录方式')
    const ctl = new AbortController()
    this.active = ctl
    try {
      const auth = await this.auth(c, ctl.signal)
      try {
        const code = await withCallback(ctl.signal, async (redirectTo) => {
          const result = await auth.signInWithOAuth({
            provider,
            options: { redirectTo, skipBrowserRedirect: true },
          })
          if (!result.data.url) throw Error()
          const url = new URL(result.data.url)
          if (
            url.origin !== c.origin ||
            url.pathname !== '/auth/v1/authorize' ||
            url.searchParams.get('redirect_to') !== redirectTo ||
            url.searchParams.get('code_challenge_method')?.toLowerCase() !== 's256' ||
            !url.searchParams.has('code_challenge') ||
            ctl.signal.aborted
          )
            throw Error()
          await this.desktop.open(url.href)
        })
        const result = await auth.exchangeCodeForSession(code)
        if (result.error) profileError('登录验证失败，请重新登录')
        await this.verify(c, result.data.session, provider, ctl.signal)
      } finally {
        await auth.dispose()
      }
    } catch {
      profileError(ctl.signal.aborted ? '已取消登录' : '登录未完成，请检查授权和回调地址后重试')
    } finally {
      this.active = undefined
    }
  }
  async logout(forget: boolean) {
    this.cancel()
    const c = this.config
    this.persist(c && !forget ? { ...c, login: undefined } : undefined)
    if (!c?.login) return
    try {
      const response = await this.request(c, '/auth/v1/logout?scope=local', {
        method: 'POST',
        headers: { authorization: 'Bearer ' + c.login.access },
      })
      if (response.ok) return
    } catch {}
    return '本机登录信息已清除，云端未确认注销。'
  }
  private async authorize() {
    const c = this.config
    if (!c?.login) profileError('请先登录')
    if (c.login.expires < Date.now() + 60000) {
      const client = await this.auth(c)
      try {
        const result = await client.refreshSession({ refresh_token: c.login.refresh })
        if (result.error) profileError('登录已过期，请退出后重新登录')
        await this.verify(c, result.data.session, c.login.provider)
      } finally {
        await client.dispose()
      }
    }
    return this.config!.login!
  }
  async snapshot(op: 'check' | 'download' | 'upload' | 'remove', expected?: string | null, sealed?: string) {
    const login = await this.authorize()
    const saving = op === 'upload',
      creating = saving && expected === null
    if (op !== 'check' && !creating && (typeof expected !== 'string' || !uuid.test(expected)))
      profileError('请重新检查云端版本')
    const query = new URLSearchParams({
      select: 'revision,updated_at' + (op === 'download' ? ',content' : ''),
    })
    if (!creating) query.set('owner', 'eq.' + login.id)
    if (expected) query.set('revision', 'eq.' + expected)
    const body = saving
      ? JSON.stringify({
          ...(creating ? { owner: login.id } : {}),
          revision: randomUUID(),
          content: sealed,
          updated_at: new Date().toISOString(),
        })
      : undefined
    const response = await this.request(this.config!, '/rest/v1/linku_profiles?' + query, {
      method: saving ? (creating ? 'POST' : 'PATCH') : op === 'remove' ? 'DELETE' : 'GET',
      headers: {
        authorization: 'Bearer ' + login.access,
        'Content-Type': 'application/json',
        Prefer: 'return=representation',
      },
      body,
    })
    if (response.status === 409) profileError('云端已变化，请重新检查后再操作')
    if (response.status === 401) profileError('请重新登录')
    if (!response.ok) profileError('云端设置不可用，请检查同步表和访问策略')
    const rows = await response.json()
    if (Array.isArray(rows) && !rows.length && op === 'check') return { remote: null }
    if (
      !Array.isArray(rows) ||
      rows.length !== 1 ||
      !uuid.test(rows[0]?.revision) ||
      !Number.isFinite(Date.parse(rows[0].updated_at))
    )
      profileError('云端已变化，请重新检查后再操作')
    const remote: CloudRevision = { id: rows[0].revision, at: Date.parse(rows[0].updated_at) }
    if (op === 'download' && (typeof rows[0].content !== 'string' || rows[0].content.length > profileLimit))
      profileError('云端设置无效')
    return {
      remote: op === 'remove' ? null : remote,
      sealed: op === 'download' ? String(rows[0].content) : undefined,
    }
  }
}
