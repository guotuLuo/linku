import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { basename } from 'node:path'

const repo = 'https://github.com/guotuLuo/linku'
// Published archives retain their original names and installers.
const product = tag => /^v1\.[0-3]\./.test(tag) ? 'BullBear' : 'linku'
const fileName = tag => `${product(tag)}-${tag.slice(1)}-win-x64.zip`

// The first release with the per-user installer was v1.1.7.
export function releaseNotes(changelog, tag, sha256) {
  const sections = changelog.replace(/\r\n/g, '\n').split(/^## /m).slice(1)
  const entries = sections.map(section => {
    const [heading, ...lines] = section.split('\n')
    const match = heading.match(/^\[(v\d+\.\d+\.\d+)\]\(([^)]+)\) · (.+)$/)
    if (!match) return
    const [, id, url, title] = match
    if (url !== `${repo}/releases/tag/${id}`) throw Error(`版本链接与 ${id} 不符`)
    return { id, title, text: lines.join('\n').trim() }
  })
  const index = entries.findIndex(entry => entry?.id === tag)
  const current = entries[index]
  const previous = entries[index + 1]?.id
  if (!current?.text || !previous || entries.some((e, i) => i !== index && e?.id === tag)) {
    throw Error(`请检查 CHANGELOG.md 中的 ${tag} 标题、正文及上一版本`)
  }
  if (!/^[a-f0-9]{64}$/.test(sha256)) throw Error('SHA-256 校验值无效')
  const file = fileName(tag)
  const body = [
    current.text,
    `**[下载 Windows x64](${repo}/releases/download/${tag}/${file})** · [安装与升级](${repo}/blob/develop/docs/guide.md#安装与升级) · [对比 ${previous}](${repo}/compare/${previous}...${tag})`,
    '<details>\n<summary>安装与 SHA-256 校验</summary>',
    '程序未签名。升级前请退出旧窗口，备份工作区并保留原数据目录。完整解压后，在程序目录打开 PowerShell，运行 \`.\\Install-' + product(tag) + '.ps1 -UpdateShortcut\`。',
    `\`${file}\`\n\n\`${sha256}\``,
    '</details>',
  ].join('\n\n')
  return { name: `${tag} · ${current.title}`, body }
}

if (import.meta.main) {
  const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
  const tag = 'v' + manifest.version
  const zip = process.argv[2]
  if (!zip || basename(zip) !== fileName(tag)) throw Error(`请传入 ${fileName(tag)} 的路径`)
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(zip)) hash.update(chunk)
  const changelog = await readFile(new URL('../CHANGELOG.md', import.meta.url), 'utf8')
  if (!changelog.match(/^## .+$/m)?.[0].startsWith(`## [${tag}]`)) {
    throw Error(`请把 ${tag} 写在 CHANGELOG.md 最前面`)
  }
  console.log(JSON.stringify(releaseNotes(changelog, tag, hash.digest('hex'))))
}
