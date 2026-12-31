import { randomBytes, createCipheriv, createDecipheriv, scrypt } from 'node:crypto'
import { defaultPreferences, isEngine, type Snippet } from '../shared/contracts'
import type { ProfilePreferences } from '../shared/account'
import type { Workspace } from './types'

const prefix = 'linku-profile-v1.'
export const profileLimit = 870400
export interface PortableProfile {
  at: number
  name: string
  prefs: ProfilePreferences
  snippets?: Snippet[]
}

export function profileError(message: string): never {
  throw Object.assign(Error(message), { status: 422 })
}

function text(value: unknown, length: number) {
  if (typeof value !== 'string' || !value.trim() || value.length > length || value.includes('\0'))
    profileError('个人设置内容无效')
  return value.trim()
}

// The same allowlist is applied in both directions. Never serialize the
// workspace, auth sessions, raw preferences or arbitrary extended fields.
function validate(input: PortableProfile): PortableProfile {
  if (!input || !Number.isSafeInteger(input.at) || input.at <= 0 || input.at > 8640000000000000 || !input.prefs)
    profileError('个人设置格式无效')
  const { theme, engine, start, prompts, tokens, timestamps } = input.prefs
  if (
    !['system', 'light', 'dark'].includes(theme) ||
    (engine !== 'auto' && !isEngine(engine)) ||
    !['project', 'chat'].includes(start) ||
    [prompts, tokens, timestamps].some((v) => typeof v !== 'boolean')
  )
    profileError('偏好设置无效')
  const out: PortableProfile = {
    name: text(input.name, 24),
    at: input.at,
    prefs: { theme, engine, start, prompts, tokens, timestamps },
  }
  if (input.snippets !== undefined) {
    if (!Array.isArray(input.snippets) || input.snippets.length > 32) profileError('常用提示词数量无效')
    const names = new Set<string>()
    out.snippets = input.snippets.map((item) => {
      const name = text(item?.name, 32)
      const value = text(item?.text, 4000)
      if (names.has(name.toLowerCase())) profileError('常用提示词重名')
      if (
        /\b(?:authorization\s*:|sk-[\w-]{10,}|bearer\s+\S+|(?:api[_-]?key|password|token)\s*[:=]\s*\S+)|-----BEGIN .*PRIVATE KEY-----/i.test(
          value + '\n' + name
        )
      )
        profileError('提示词里可能包含凭据，请先移除或取消勾选提示词')
      names.add(name.toLowerCase())
      return { name, text: value }
    })
  }
  return out
}

export function portableProfile(workspace: Workspace, includeSnippets: boolean) {
  return validate({
    at: Date.now(),
    name: workspace.name || '我',
    prefs: { ...defaultPreferences, ...workspace.preferences },
    ...(includeSnippets && workspace.snippets?.length ? { snippets: workspace.snippets } : {}),
  })
}

function derive(secret: string, salt: Buffer) {
  if (typeof secret !== 'string' || secret.trim().length < 10 || secret.length > 256)
    profileError('请使用 10 到 256 个字符的备份密码')
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(
      secret.normalize('NFC'),
      salt,
      32,
      { N: 65536, r: 8, p: 2, maxmem: 96 * 1024 * 1024 },
      (err, key) => {
        if (err) reject(err)
        else resolve(key)
      }
    )
  })
}

export async function sealProfile(value: PortableProfile, passphrase: string) {
  const data = Buffer.from(JSON.stringify(validate(value)))
  const salt = randomBytes(16),
    iv = randomBytes(12)
  const key = await derive(passphrase, salt)
  try {
    const cipher = createCipheriv('aes-256-gcm', key, iv)
    cipher.setAAD(Buffer.from(prefix))
    const encoded =
      prefix +
      Buffer.concat([salt, iv, cipher.update(data), cipher.final(), cipher.getAuthTag()]).toString('base64url')
    if (encoded.length > profileLimit) profileError('个人设置过大，请减少提示词')
    return encoded
  } finally {
    key.fill(0)
    data.fill(0)
  }
}

export async function openProfile(value: string, passphrase: string) {
  if (typeof value !== 'string' || !value.startsWith(prefix) || value.length > profileLimit)
    profileError('请选择 linku 的加密设置文件')
  const encoded = value.slice(prefix.length)
  const bytes = Buffer.from(encoded, 'base64url')
  if (bytes.length <= 44 || bytes.toString('base64url') !== encoded) profileError('加密设置文件不完整')
  const key = await derive(passphrase, bytes.subarray(0, 16))
  try {
    const cipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(16, 28))
    cipher.setAAD(Buffer.from(prefix))
    cipher.setAuthTag(bytes.subarray(-16))
    const plain = Buffer.concat([cipher.update(bytes.subarray(28, -16)), cipher.final()])
    try {
      return validate(JSON.parse(plain.toString('utf8')))
    } finally {
      plain.fill(0)
    }
  } catch {
    return profileError('备份密码不正确，或文件已损坏')
  } finally {
    key.fill(0)
  }
}

export function restoreProfile(workspace: Workspace, profile: PortableProfile, snippets: boolean) {
  workspace.name = profile.name
  workspace.preferences = { ...defaultPreferences, ...workspace.preferences, ...profile.prefs }
  if (snippets && profile.snippets?.length) workspace.snippets = profile.snippets
  for (const agent of workspace.agents) if (agent.owner === 'owner') agent.author = profile.name
}
