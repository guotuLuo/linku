// Release signing is deliberately separate from the builds. The private
// key is protected for the current Windows user and never goes to GitHub.
import { generateKeyPairSync, createPrivateKey, createPublicKey, createHash, sign, verify } from 'node:crypto'
import { readFileSync, writeFileSync, mkdirSync, existsSync, createReadStream, lstatSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const trust = join(repo, 'host/update-key.json')
const keyFile =
  process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'linku-publisher', 'update-v1.dpapi')
const version = JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8')).version
const readPublic = (key) =>
  Buffer.from(createPublicKey(key).export({ format: 'jwk' }).x, 'base64url').toString('base64')
function protect(bytes, operation) {
  const script = [
    "$ErrorActionPreference = 'Stop'",
    'Add-Type -AssemblyName System.Security',
    '$data = [Convert]::FromBase64String([Console]::In.ReadToEnd())',
    '$result = [Security.Cryptography.ProtectedData]::' +
      operation +
      '($data, $null, [Security.Cryptography.DataProtectionScope]::CurrentUser)',
    '[Console]::Out.Write([Convert]::ToBase64String($result))',
  ].join('\n')
  const ps = join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe')
  const result = spawnSync(ps, ['-NoProfile', '-NonInteractive', '-Command', script], {
    windowsHide: true,
    input: bytes.toString('base64'),
    timeout: 15000,
  })
  if (result.status !== 0 || !result.stdout?.length)
    throw Error('当前 Windows 账号无法保护或读取发布签名密钥。')
  const output = Buffer.from(result.stdout.toString('ascii'), 'base64')
  result.stdout.fill(0)
  return output
}
function init() {
  if (existsSync(trust) || existsSync(keyFile)) throw Error('已配置更新公钥或本机签名密钥，拒绝覆盖。')
  const { privateKey } = generateKeyPairSync('ed25519')
  const der = privateKey.export({ format: 'der', type: 'pkcs8' })
  try {
    mkdirSync(dirname(keyFile), { recursive: true, mode: 0o700 })
    writeFileSync(keyFile, protect(der, 'Protect'), { flag: 'wx', mode: 0o600 })
    writeFileSync(trust, JSON.stringify({ ed25519: readPublic(privateKey) }) + '\n', { flag: 'wx' })
  } finally {
    der.fill(0)
  }
  console.log('已生成受当前 Windows 账号保护的发布密钥及客户端公钥。')
}
function readKey() {
  const bytes = protect(readFileSync(keyFile), 'Unprotect')
  try {
    const key = createPrivateKey({ key: bytes, format: 'der', type: 'pkcs8' })
    if (readPublic(key) !== JSON.parse(readFileSync(trust, 'utf8')).ed25519)
      throw Error('签名密钥与当前内置公钥不匹配。')
    return key
  } finally {
    bytes.fill(0)
  }
}
async function publish() {
  const key = readKey()
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error('只签发正式版本')
  const source = readFileSync(join(repo, 'CHANGELOG.md'), 'utf8').replace(/\r\n/g, '\n').split(/^## /m)[1]
  if (!source?.startsWith('[v' + version + '](')) throw Error('CHANGELOG.md 顶部版本不符')
  const notes = source
    .split('\n')
    .filter((s) => s.startsWith('- '))
    .slice(0, 5)
    .map((s) =>
      s
        .slice(2)
        .replace(/[\x60*]/g, '')
        .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
        .slice(0, 250)
    )
  const assets = {}
  for (const platform of ['win-x64', 'mac-arm64', 'ios-source']) {
    const file = join(repo, 'release', 'linku-' + version + '-' + platform + '.zip')
    const info = lstatSync(file)
    if (!info.isFile() || !info.size || info.size > 536870912) throw Error('制品不存在或大小异常')
    const hasher = createHash('sha256')
    for await (const piece of createReadStream(file)) hasher.update(piece)
    assets[platform] = { size: info.size, sha256: hasher.digest('hex') }
  }
  const data = Buffer.from(JSON.stringify({ schema: 1, app: 'guotuLuo/linku', version, notes, assets }))
  const signature = sign(null, data, key)
  if (!verify(null, data, createPublicKey(key), signature)) throw Error('发布清单签名校验失败')
  const manifest =
    JSON.stringify({ payload: data.toString('base64'), signature: signature.toString('base64') }) + '\n'
  const dest = join(repo, 'release', 'linku-update.json')
  if (existsSync(dest)) {
    if (readFileSync(dest, 'utf8') !== manifest) throw Error('已存在其他版本清单，请先核对并移走旧副本。')
  } else writeFileSync(dest, manifest, { flag: 'wx' })
  console.log('linku-update.json', version, createHash('sha256').update(manifest).digest('hex'))
}
if (process.platform !== 'win32' || !keyFile) throw Error('请在 Windows 发布机上签发清单。')
if (process.argv[2] === '--init') init()
else if (process.argv[2] === '--check') {
  readKey()
  console.log('本机发布密钥与内置公钥匹配。')
} else if (!process.argv[2]) await publish()
else throw Error('不支持的签名参数')
