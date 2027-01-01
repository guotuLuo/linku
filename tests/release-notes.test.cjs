const {test} = require('node:test')
const assert = require('node:assert/strict')

const repo = 'https://github.com/guotuLuo/linku'
const notes = [
  '# 版本记录',
  '## [v2.0.0](' + repo + '/releases/tag/v2.0.0) · 分屏',
  '',
  '同时查看两条会话。',
  '',
  '## [v1.9.4](' + repo + '/releases/tag/v1.9.4) · 旧版',
  '旧版说明。',
].join('\r\n')
const digest = '12ab'.repeat(16)

test('发布说明只使用当前版本的正文，并链接到实际的上一版', async () => {
  const {releaseNotes} = await import('../scripts/release-notes.mjs')
  const {name, body} = releaseNotes(notes, 'v2.0.0', digest)
  assert.equal(name, 'v2.0.0 · 分屏')
  assert.ok(body.startsWith('同时查看两条会话。\n\n'))
  assert.ok(!body.includes('旧版说明'))
  assert.ok(body.includes(repo + '/compare/v1.9.4...v2.0.0'))
  assert.ok(body.includes(repo + '/releases/download/v2.0.0/linku-2.0.0-win-x64.zip'))
  assert.ok(body.includes('Install-linku.ps1'))
  assert.ok(body.includes(digest))
})

test('更名之前的发布仍指向原压缩包和安装命令', async () => {
  const {releaseNotes} = await import('../scripts/release-notes.mjs')
  const legacy = notes.replaceAll('v2.0.0', 'v1.3.1').replaceAll('v1.9.4', 'v1.3.0')
  const {body} = releaseNotes(legacy, 'v1.3.1', digest)
  assert.ok(body.includes(repo + '/releases/download/v1.3.1/BullBear-1.3.1-win-x64.zip'))
  assert.ok(body.includes('Install-BullBear.ps1'))
})

test('拒绝缺少或重复的版本、错误的标签链接和无效校验值', async () => {
  const {releaseNotes} = await import('../scripts/release-notes.mjs')
  assert.throws(() => releaseNotes(notes, 'v2.0.1', digest))
  assert.throws(() => releaseNotes(notes + '\n' + notes, 'v2.0.0', digest))
  assert.throws(() => releaseNotes(notes.replace('/tag/v2', '/tag/v3'), 'v2.0.0', digest))
  assert.throws(() => releaseNotes(notes, 'v2.0.0', ''))
})

test('macOS 校验值存在时增加 macOS 下载链接和安装说明', async () => {
  const {releaseNotes} = await import('../scripts/release-notes.mjs')
  const mac = 'cd'.repeat(32)
  const {body} = releaseNotes(notes, 'v2.0.0', digest, mac)
  assert.ok(body.includes(repo + '/releases/download/v2.0.0/linku-2.0.0-mac-arm64.zip'))
  assert.ok(body.includes(mac))
  assert.ok(body.includes('按住 Control'))
})

test('拒绝无效的 macOS 校验值', async () => {
  const {releaseNotes} = await import('../scripts/release-notes.mjs')
  assert.throws(() => releaseNotes(notes, 'v2.0.0', digest, 'abc'))
})

test('仅在提供 iPhone 工程校验值时加入相应的下载和安装链接', async () => {
  const {releaseNotes} = await import('../scripts/release-notes.mjs')
  const hash='aabe'.repeat(16)
  const {body} = releaseNotes(notes, 'v2.0.0', digest, '', hash)
  assert.ok(body.includes(repo + '/releases/download/v2.0.0/linku-2.0.0-ios-source.zip'))
  assert.ok(body.includes(repo + '/blob/v2.0.0/ios/README.md'))
  assert.ok(body.includes(hash))
  assert.ok(!body.includes('mac-arm64'))
  assert.ok(!releaseNotes(notes, 'v2.0.0', digest).body.includes('ios-source'))
  assert.throws(()=>releaseNotes(notes,'v2.0.0',digest,'','bad'),/iOS/)
})

test('DMG 优先用于手动升级，ZIP 与磁盘映像各有对应的链接和校验值', async () => {
  const {releaseNotes} = await import('../scripts/release-notes.mjs')
  const zip = '40'.repeat(32)
  const dmg = 'ab'.repeat(32)
  const {body} = releaseNotes(notes, 'v2.0.0', digest, zip, '', dmg)
  const path = repo + '/releases/download/v2.0.0/linku-2.0.0-mac-arm64'
  assert.ok(body.includes(path + '.dmg') && body.includes(path + '.zip'))
  assert.ok(body.indexOf(path + '.dmg') < body.indexOf(path + '.zip'))
  assert.ok(body.includes('⌘Q') && body.includes(dmg) && body.includes(zip))
  assert.throws(() => releaseNotes(notes, 'v2.0.0', digest, zip, '', 'bad'), /DMG/)
  assert.throws(() => releaseNotes(notes, 'v2.0.0', digest, '', '', dmg), /DMG/)
})
