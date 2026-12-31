const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const sharp = require('sharp')
const pkg = require('../package.json')

const web = name => fs.readFileSync(path.join(__dirname, '../build/host/web', name))

test('安装到主屏幕、网页标题和桌面程序显示相同的小写名称', () => {
  assert.equal(pkg.name, 'linku')
  assert.equal(pkg.productName, pkg.name)
  const manifest = JSON.parse(web('manifest.webmanifest'))
  assert.equal(manifest.name, pkg.productName)
  assert.equal(manifest.short_name, pkg.productName)
  const html = web('index.html').toString()
  assert.ok(html.includes(`<title>${pkg.productName}</title>`))
  assert.ok(html.includes(`name="apple-mobile-web-app-title" content="${pkg.productName}"`))
})

test('Windows 图标组与网页共用黑底、白环和右上方的蓝弧', async () => {
  const ico = web(pkg.name + '.ico')
  assert.equal(ico.readUInt16LE(2), 1)
  const sizes = []
  for (let i = 0; i < ico.readUInt16LE(4); i++) {
    const item = 6 + i * 16
    const width = ico[item] || 256
    const start = ico.readUInt32LE(item + 12)
    const bytes = ico.subarray(start, start + ico.readUInt32LE(item + 8))
    const meta = await sharp(bytes).metadata()
    assert.equal(meta.width, width)
    assert.equal(meta.height, width)
    if (width === 32 || width === 256) assert.deepEqual(bytes, web(`icon-${width}.png`))
    sizes.push(width)
  }
  for (const px of [16, 32, 48, 256]) assert.ok(sizes.includes(px))
  const rgb = await sharp(web('icon-256.png')).removeAlpha().raw().toBuffer()
  const pixel = (x, y) => rgb.toString('hex', (y * 256 + x) * 3, (y * 256 + x + 1) * 3)
  assert.equal(pixel(0, 0), '000000')
  assert.equal(pixel(120, 136), '000000')
  assert.equal(pixel(120, 68), 'ffffff')
  assert.equal(pixel(191, 65), '287bff')
})
