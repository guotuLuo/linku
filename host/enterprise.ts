import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { createLocalJWKSet, createRemoteJWKSet, jwtVerify } from 'jose'
import { engines, type AuditRow, type Engine, type User } from '../shared/contracts'

const flags = [
  'requireSSO',
  'pairing',
  'mobile',
  'remoteApprovals',
  'pushNotifications',
  'sharing',
  'customer',
  'writes',
  'terminal',
  'gitPush',
  'handoff',
  'history',
  'allowCliDrafts',
] as const
const arrays = ['engines', 'configs', 'models', 'draftEngines'] as const
type Policy = Partial<Record<(typeof flags)[number], boolean> & Record<(typeof arrays)[number], string[]>>
function loadPolicy(file?: string): Policy {
  if (!file) return {}
  const obj = JSON.parse(fs.readFileSync(file, 'utf8'))
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw Error('无效权限策略')
  for (const [key, v] of Object.entries(obj)) {
    if ((flags as readonly string[]).includes(key) && typeof v === 'boolean') continue
    if (
      (arrays as readonly string[]).includes(key) &&
      Array.isArray(v) &&
      v.every(
        (x) =>
          typeof x === 'string' &&
          !!x.trim() &&
          (!key.toLowerCase().includes('engines') || engines.some((name) => name === x))
      )
    )
      continue
    throw Error('无效的权限策略字段')
  }
  return obj
}
const digest = (s: string) => createHash('sha256').update(s).digest('hex')
export function enterprise(dir: string, env: NodeJS.ProcessEnv) {
  const policy = loadPolicy(env.BULLBEAR_POLICY_FILE)
  const issuer = env.BULLBEAR_SSO_ISSUER,
    audience = env.BULLBEAR_SSO_AUDIENCE,
    jwks = env.BULLBEAR_SSO_JWKS
  const file = path.join(dir, 'audit.jsonl')
  const recent: AuditRow[] = []
  if (fs.existsSync(file)) {
    const fd = fs.openSync(file, 'r')
    try {
      const size = fs.fstatSync(fd).size,
        len = Math.min(size, 65536),
        buf = Buffer.alloc(len)
      fs.readSync(fd, buf, 0, len, size - len)
      for (const line of buf.toString().trim().split('\n').slice(-100).reverse()) {
        try {
          recent.push(JSON.parse(line))
        } catch {}
      }
    } finally {
      fs.closeSync(fd)
    }
  }
  if ((policy.requireSSO || issuer || audience || jwks) && !(issuer && audience && jwks))
    throw Error('请完整配置企业登录')
  const keys = jwks
    ? jwks.startsWith('https://')
      ? createRemoteJWKSet(new URL(jwks), { timeoutDuration: 5000 })
      : createLocalJWKSet(JSON.parse(fs.readFileSync(jwks, 'utf8')))
    : undefined
  const tenants = [issuer, audience, env.BULLBEAR_MEMBER_GROUP, env.BULLBEAR_SUPPORT_GROUP].join('|')
  const realm = digest(tenants)
  function audit(action: string, user: User | undefined, status: number, target?: unknown) {
    const row: AuditRow = {
      at: Date.now(),
      action,
      role: user?.role || 'system',
      actor: user ? digest(user.id + '|' + (user.device || '')).slice(0, 12) : '-',
      status,
      target: typeof target === 'string' ? digest(target).slice(0, 12) : undefined,
    }
    fs.appendFileSync(file, JSON.stringify(row) + '\n', { mode: 0o600 })
    recent.unshift(row)
    recent.length = Math.min(100, recent.length)
  }
  function permits(engine: Engine, config?: string, model?: string) {
    return (
      (!policy.engines || policy.engines.includes(engine)) &&
      (!policy.configs || (!!config && policy.configs.includes(engine + ':' + config))) &&
      (!policy.models || (!!model && policy.models.includes(engine + ':' + model)))
    )
  }
  async function identify(assertion: string) {
    if (!keys || !issuer || !audience || assertion.length > 16000) throw Error()
    const { payload } = await jwtVerify(assertion, keys, {
      issuer,
      audience,
      algorithms: ['RS256', 'ES256'],
      requiredClaims: ['sub', 'exp', 'iat', 'jti'],
      maxTokenAge: '10m',
    })
    const groups = payload.groups
    if (
      !Array.isArray(groups) ||
      !payload.sub ||
      !payload.exp ||
      typeof payload.jti !== 'string' ||
      !payload.jti
    )
      throw Error()
    const member = groups.includes(env.BULLBEAR_MEMBER_GROUP || 'bullbear-member'),
      support = groups.includes(env.BULLBEAR_SUPPORT_GROUP || 'bullbear-support')
    if (member === support) throw Error()
    const role = member ? ('member' as const) : ('support' as const)
    const name =
      (typeof payload.name === 'string' && payload.name.trim().slice(0, 28)) || (member ? '团队成员' : '客服')
    return {
      role,
      name,
      realm,
      user: 'org-' + digest(issuer + '|' + payload.sub + '|' + role),
      assertion: digest(payload.jti),
      expires: Math.min(Date.now() + 8 * 3600000, payload.exp * 1000),
    }
  }
  return { policy, realm, permits, identify, audit, recent, sso: !!keys }
}
