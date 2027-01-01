import {createRequire} from 'node:module'
import fs from 'node:fs/promises'
import {existsSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {dirname, join, resolve} from 'node:path'
import {createPackage, getRawHeader} from '@electron/asar'
import {build} from 'esbuild'
import sharp from 'sharp'

const require=createRequire(import.meta.url)
const electron=require('electron')
const pkg=require('../package.json')
const arch=process.arch
if(process.platform!=='darwin')throw Error('在 macOS 上构建，Windows x64 请使用 npm run dist')
if(arch!=='arm64'&&arch!=='x64')throw Error('不支持的 macOS 架构：'+arch)
const versioned=process.env.BULLBEAR_VERSIONED==='1'
const dest=resolve(versioned?`release/linku-${pkg.version}-mac-${arch}`:`release/linku-mac-${arch}`)
const stage=resolve(`.stage/mac-${pkg.version}-${arch}`)
const app=join(dest,'linku.app')
const resources=join(app,'Contents','Resources')
const zip=resolve(`release/linku-${pkg.version}-mac-${arch}.zip`)

await fs.rm(dest,{recursive:true,force:true})
await fs.rm(stage,{recursive:true,force:true})
await fs.mkdir(stage,{recursive:true})
await fs.mkdir(dest,{recursive:true})
await fs.cp('build/host/web',join(stage,'web'),{recursive:true})
// The CommonJS JSONC parser resolves its implementation modules dynamically.
await fs.cp('node_modules/jsonc-parser',join(stage,'node_modules/jsonc-parser'),{recursive:true})
await build({
  entryPoints:['host/update-preload.ts','host/history-worker.ts','host/desktop.ts'],external:['electron','original-fs','jsonc-parser'],
  bundle:true,platform:'node',target:'node22',format:'cjs',outdir:stage,
  outExtension:{'.js':'.cjs'},legalComments:'eof'
})
await fs.writeFile(join(stage,'package.json'),JSON.stringify({
  name:pkg.name,productName:pkg.productName,main:'desktop.cjs',version:pkg.version
}))

// Build the rounded-square macOS artwork from the shared brand SVG.
const mask=Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="824" height="824"><rect width="824" height="824" rx="185" fill="#fff"/></svg>')
const face=await sharp('app-icon.svg',{density:192}).resize(824,824,{fit:'contain'}).ensureAlpha()
  .composite([{input:mask,blend:'dest-in'}]).png().toBuffer()
const canvas=await sharp({create:{width:1024,height:1024,channels:4,background:{r:0,g:0,b:0,alpha:0}}})
  .composite([{input:face,left:100,top:100}]).png().toBuffer()
const iconset=join(stage,'linku.iconset')
await fs.mkdir(iconset,{recursive:true})
for(const [name,size] of [
  ['icon_16x16.png',16],['icon_16x16@2x.png',32],
  ['icon_32x32.png',32],['icon_32x32@2x.png',64],
  ['icon_128x128.png',128],['icon_128x128@2x.png',256],
  ['icon_256x256.png',256],['icon_256x256@2x.png',512],
  ['icon_512x512.png',512],['icon_512x512@2x.png',1024],
])await sharp(canvas).resize(size,size).png().toFile(join(iconset,name))
execFileSync('iconutil',['-c','icns',iconset,'-o',join(stage,'linku.icns')])

const electronApp=resolve(dirname(electron),'../..')
if(!existsSync(join(electronApp,'Contents','Info.plist')))throw Error('找不到 Electron.app：'+electronApp)
execFileSync('ditto',[electronApp,app])
await fs.rm(join(resources,'default_app.asar'),{force:true})
await fs.copyFile(join(stage,'linku.icns'),join(resources,'linku.icns'))
await fs.rm(join(resources,'electron.icns'),{force:true})
await createPackage(stage,join(resources,'app.asar'))
const plist=join(app,'Contents','Info.plist')
const set=(key,value)=>execFileSync('plutil',['-replace',key,'-string',value,plist])
await fs.rename(join(app,'Contents','MacOS','Electron'),join(app,'Contents','MacOS','linku'))
for(const [key,value] of [
  ['CFBundleDisplayName','linku'],['CFBundleName','linku'],
  ['CFBundleExecutable','linku'],['CFBundleIdentifier','com.linku.workbench'],
  ['CFBundleShortVersionString',pkg.version],['CFBundleVersion',pkg.version],
  ['CFBundleIconFile','linku.icns'],['LSApplicationCategoryType','public.app-category.productivity'],
])set(key,value)
const headerHash=createHash('sha256').update(getRawHeader(join(resources,'app.asar')).headerString).digest('hex')
execFileSync('plutil',['-replace','ElectronAsarIntegrity','-json',
  JSON.stringify({'Resources/app.asar':{algorithm:'SHA256',hash:headerHash}}),plist])
// Keep the full offline guide and license files next to the app in the archive.
await fs.copyFile('docs/guide.md',join(dest,'README.md'))
for (const file of ['account.md','account-schema.sql']) await fs.copyFile(join('docs',file),join(dest,file))
for(const doc of ['ENTERPRISE.md','policy.example.json'])await fs.copyFile(doc,join(dest,doc))
for(const file of ['LICENSE'])await fs.copyFile(file,join(dest,'LICENSE'))
await fs.copyFile('node_modules/electron/dist/LICENSE',join(dest,'LICENSE-Electron.txt'))
await fs.copyFile('node_modules/electron/dist/LICENSES.chromium.html',join(dest,'LICENSES.chromium.html'))
for(const face of ['inter','noto-sans-sc']) {
  await fs.copyFile('node_modules/@fontsource-variable/'+face+'/LICENSE',join(dest,'LICENSE-'+face+'.txt'))
}
await fs.copyFile('node_modules/@supabase/auth-js/LICENSE',join(dest,'LICENSE-supabase-auth-js.txt'))
const authDir = dirname(require.resolve('@supabase/auth-js'))
const tsFiles = dirname(require.resolve('tslib/package.json',{paths:[authDir]}))
await fs.copyFile(join(tsFiles,'LICENSE.txt'),join(dest,'LICENSE-tslib.txt'))
for(const name of ['fflate','pdfjs-dist','highlight.js','react','react-dom','scheduler','qrcode','lucide-react','dijkstrajs','pngjs','encode-utf8','markdown-it','linkify-it','entities','mdurl','punycode.js','uc.micro','smol-toml','jsonc-parser','yaml','jose','diff','web-push','asn1.js','bn.js','inherits','minimalistic-assert','safer-buffer','http_ece','https-proxy-agent','agent-base','debug','ms','jws','jwa','buffer-equal-constant-time','ecdsa-sig-formatter','safe-buffer','minimist']) {
  const dir='node_modules/'+name
  const file=(await fs.readdir(dir).catch(()=>[])).find(f=>/^licen[sc]e/i.test(f))
  if(file)await fs.copyFile(join(dir,file),join(dest,'LICENSE-'+name+'.txt'))
}
execFileSync('codesign',['--force','--deep','--sign','-','--timestamp=none',app],{stdio:'inherit'})
execFileSync('codesign',['--verify','--deep','--strict','--verbose=2',app],{stdio:'inherit'})
await fs.rm(zip,{force:true})
execFileSync('ditto',['--norsrc','-c','-k','--keepParent',dest,zip])
const digest=createHash('sha256')
digest.update(await fs.readFile(zip))
console.log('macOS',arch+':',join(dest,'linku.app'))
console.log('ZIP:',zip)
console.log('SHA-256:',digest.digest('hex'))

// The ZIP stays compatible with the v1.8.0 signed updater. The first install
// should expose only the app and the standard Applications drop target.
const imageRoot=join(stage,'disk-image')
const dmg=zip.replace(/\.zip$/,'.dmg')
await fs.mkdir(imageRoot)
execFileSync('/usr/bin/ditto',[app,join(imageRoot,'linku.app')])
await fs.symlink('/Applications',join(imageRoot,'Applications'))
execFileSync('/usr/bin/hdiutil',['create','-ov','-format','UDZO','-fs','HFS+',
  '-volname','linku '+pkg.version,'-srcfolder',imageRoot,dmg],{stdio:'inherit'})
execFileSync('/usr/bin/hdiutil',['verify',dmg],{stdio:'inherit'})
console.log('DMG:',dmg)
console.log('SHA-256:',createHash('sha256').update(await fs.readFile(dmg)).digest('hex'))
