import { createHash, createPublicKey, verify } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import trust from './update-key.json'

export const releases = 'https://github.com/guotuLuo/linku/releases'
export const feedUrl = releases + '/latest/download/linku-update.json'
export type UpdateTarget = 'win-x64' | 'mac-arm64' | 'mac-x64'
export type UpdateFetch = (url: string, options: RequestInit) => Promise<Response>
export interface Release {
  version: string
  notes: string[]
  size: number
  sha256: string
  name: string
}
const maxManifest = 32768
const maxDownload = 512 * 1024 * 1024
const semver = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/

export function newer(left: string, right: string) {
  if (!semver.test(left) || !semver.test(right)) return false
  const a = left.split('.').map(Number),
    b = right.split('.').map(Number)
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i]
  return false
}

export class UpdateError extends Error {}
const invalid = () => new UpdateError('更新清单未通过验证，已停止更新。')

function decode(input: unknown) {
  if (typeof input !== 'string' || !input || input.length > maxManifest) throw invalid()
  const data = Buffer.from(input, 'base64')
  if (data.toString('base64') !== input) throw invalid()
  return data
}

// The pinned key is part of the application. There is no key, URL, filename,
// command or destination supplied by the renderer or by a release description.
export function verifyRelease(raw: string, target: UpdateTarget, publicKey = trust.ed25519): Release {
  try {
    if (raw.length > maxManifest) throw invalid()
    const envelope = JSON.parse(raw)
    const data = decode(envelope.payload),
      signature = decode(envelope.signature)
    const key = createPublicKey({
      key: { kty: 'OKP', crv: 'Ed25519', x: decode(publicKey).toString('base64url') },
      format: 'jwk',
    })
    if (signature.length !== 64 || !verify(null, data, key, signature)) throw invalid()
    const { schema, app, version, notes, assets } = JSON.parse(data.toString('utf8'))
    if (
      schema !== 1 ||
      app !== 'guotuLuo/linku' ||
      typeof version !== 'string' ||
      !semver.test(version) ||
      !Array.isArray(notes) ||
      notes.length > 8 ||
      notes.some((s) => typeof s !== 'string' || s.length > 500)
    )
      throw invalid()
    const file = assets?.[target]
    if (!file) throw new UpdateError('暂未发布适合此设备的更新包。')
    if (
      !Number.isSafeInteger(file.size) ||
      file.size <= 0 ||
      file.size > maxDownload ||
      typeof file.sha256 !== 'string' ||
      !/^[0-9a-f]{64}$/.test(file.sha256)
    )
      throw invalid()
    return {
      version,
      notes,
      size: file.size,
      sha256: file.sha256,
      name: 'linku-' + version + '-' + target + '.zip',
    }
  } catch (err) {
    if (err instanceof UpdateError) throw err
    throw invalid()
  }
}

async function request(fetch: UpdateFetch, url: string, signal: AbortSignal) {
  const response = await fetch(url, {
    credentials: 'omit',
    cache: 'no-store',
    signal,
    redirect: 'follow',
    referrerPolicy: 'no-referrer',
  })
  const final = new URL(response.url || url)
  if (
    final.protocol !== 'https:' ||
    final.username ||
    final.password ||
    final.port ||
    !['github.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com'].includes(
      final.hostname
    )
  ) {
    void response.body?.cancel().catch(() => {})
    throw new UpdateError('更新地址异常，已停止更新。')
  }
  if (response.status !== 200 || !response.body) {
    void response.body?.cancel().catch(() => {})
    throw new UpdateError(
      response.status === 404
        ? '暂时找不到已签名的更新，请稍后重试。'
        : '暂时无法从 GitHub 获取更新（' + response.status + '）。'
    )
  }
  return response.body
}

export async function readFeed(fetch: UpdateFetch, signal: AbortSignal) {
  const stream = await request(fetch, feedUrl, AbortSignal.any([signal, AbortSignal.timeout(20000)]))
  const reader = stream.getReader()
  const parts: Uint8Array[] = []
  let n = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if ((n += value.length) > maxManifest) throw invalid()
      parts.push(value)
    }
    return Buffer.concat(parts).toString('utf8')
  } finally {
    await reader.cancel().catch(() => {})
  }
}

const damaged = () => new UpdateError('下载包大小或 SHA-256 校验失败，请重新下载。')
export async function downloadRelease(
  fetch: UpdateFetch,
  release: Release,
  dest: string,
  signal: AbortSignal,
  progress: (n: number) => void
) {
  const url = releases + '/download/v' + release.version + '/' + release.name
  const idle = new AbortController()
  const timeout = setTimeout(() => idle.abort(), 60000)
  const active = AbortSignal.any([signal, idle.signal, AbortSignal.timeout(30 * 60 * 1000)])
  let created = false
  try {
    const body = await request(fetch, url, active)
    const hash = createHash('sha256')
    let count = 0
    const file = fs.createWriteStream(dest, { flags: 'wx', mode: 0o600 })
    file.once('open', () => {
      created = true
    })
    const check = new Transform({
      transform(chunk, _encoding, next) {
        timeout.refresh()
        if ((count += chunk.length) > release.size) return next(damaged())
        hash.update(chunk)
        progress(count)
        next(null, chunk)
      },
    })
    await pipeline(Readable.fromWeb(body as import('node:stream/web').ReadableStream), check, file, {
      signal: active,
    })
    if (count !== release.size || hash.digest('hex') !== release.sha256) throw damaged()
  } catch (err) {
    if (created) await fs.promises.unlink(dest).catch(() => {})
    throw err
  } finally {
    clearTimeout(timeout)
  }
}

export async function checkPackage(file: string, release: Release) {
  const stat = await fs.promises.lstat(file)
  if (!stat.isFile() || stat.size !== release.size || path.basename(file) !== release.name) throw damaged()
  const hash = createHash('sha256')
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk)
  if (hash.digest('hex') !== release.sha256) throw damaged()
}
