import {createRequire} from 'node:module'
import fs from 'node:fs/promises'
import {join, dirname, resolve} from 'node:path'
import {createPackage} from '@electron/asar'
import {rcedit} from 'rcedit'
import {build} from 'esbuild'
import {launcher} from './windows/build.mjs'

const require=createRequire(import.meta.url)
const electron=require('electron')
const pkg=require('../package.json')
const dest=resolve(process.env.BULLBEAR_VERSIONED==='1'?'release/BullBear-'+pkg.version+'-win-x64':'release/BullBear-win-x64')
const runtime=join(dest,'runtime')
const stage=resolve('.stage/ts-'+pkg.version)
if (process.platform!=='win32'||process.arch!=='x64') throw Error('Build on Windows x64')
await fs.mkdir(stage,{recursive:true})
await fs.mkdir(dest,{recursive:true})
await fs.cp('build/host/web',join(stage,'web'),{recursive:true})
// The CommonJS JSONC parser resolves its implementation modules dynamically.
await fs.cp('node_modules/jsonc-parser',join(stage,'node_modules/jsonc-parser'),{recursive:true})
await build({
  entryPoints:['host/desktop.ts','host/web.ts','host/windows.ts'],external:['electron','jsonc-parser'],
  bundle:true,platform:'node',target:'node22',format:'cjs',outdir:stage,
  outExtension:{'.js':'.cjs'},legalComments:'eof'
})
await fs.writeFile(join(stage,'package.json'),JSON.stringify({
  name:pkg.name, productName:pkg.productName, main:'desktop.cjs', version:pkg.version
}))
await fs.cp(dirname(electron),runtime,{recursive:true,filter:file=>!file.endsWith('default_app.asar')})
const exe=join(dest,'BullBear.exe')
const desktop=join(runtime,'BullBear.Host.exe')
await fs.copyFile(join(runtime,'electron.exe'),desktop)
await fs.unlink(join(runtime,'electron.exe'))
const metadata={
  icon:resolve('build/host/web/BullBear.ico'),
  'file-version':pkg.version,'product-version':pkg.version,
  'version-string':{ProductName:'BullBear',FileDescription:pkg.description,OriginalFilename:'BullBear.exe',CompanyName:'BullBear',InternalName:'BullBear'}
}
await rcedit(desktop,metadata)
await createPackage(stage,join(runtime,'resources/app.asar'))
await launcher(dest,metadata)
// A system Node process cannot read Electron ASAR paths. Reuse the same built artifacts.
for (const name of ['web','node_modules/jsonc-parser','windows.cjs']) {
  await fs.cp(join(stage,name),join(runtime,name),{recursive:true})
}
// Keep the full offline instructions in the file the Windows installer already copies.
await fs.copyFile('docs/guide.md',join(dest,'README.md'))
for (const doc of ['ENTERPRISE.md','policy.example.json']) await fs.copyFile(doc,join(dest,doc))
await fs.copyFile('scripts/windows/install.ps1',join(dest,'Install-BullBear.ps1'))
for(const name of ['BullBear-Web.cmd','BullBear-Desktop.cmd']){
  const launcher=await fs.readFile(join('scripts',name),'utf8')
  await fs.writeFile(join(dest,name),launcher.replace(/\r?\n/g,'\r\n'))
}
for (const face of ['inter','noto-sans-sc']) {
  await fs.copyFile('node_modules/@fontsource-variable/'+face+'/LICENSE',join(dest,'LICENSE-'+face+'.txt'))
}
for (const name of ['fflate','pdfjs-dist','highlight.js','react','react-dom','scheduler','qrcode','lucide-react','dijkstrajs','pngjs','encode-utf8','markdown-it','linkify-it','entities','mdurl','punycode.js','uc.micro','smol-toml','jsonc-parser','yaml','jose','diff','web-push','asn1.js','bn.js','inherits','minimalistic-assert','safer-buffer','http_ece','https-proxy-agent','agent-base','debug','ms','jws','jwa','buffer-equal-constant-time','ecdsa-sig-formatter','safe-buffer','minimist']) {
  const dir='node_modules/'+name
  const file=(await fs.readdir(dir).catch(()=>[])).find(f=>/^licen[sc]e/i.test(f))
  if(file) await fs.copyFile(join(dir,file),join(dest,'LICENSE-'+name+'.txt'))
}
console.log('Windows x64:',exe)
