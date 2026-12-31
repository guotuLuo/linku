import {mkdir, writeFile, copyFile} from 'node:fs/promises'
import { createRequire } from 'node:module'
import sharp from 'sharp'
import {build} from 'esbuild'

const web='build/host/web'
await mkdir(web, {recursive:true})
await copyFile('node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2',web+'/inter.woff2')
await copyFile('node_modules/@fontsource-variable/noto-sans-sc/files/noto-sans-sc-chinese-simplified-wght-normal.woff2',web+'/noto-sc.woff2')
await Promise.all(['index.html','manifest.webmanifest'].map(name=>copyFile('src/'+name,web+'/'+name)))
// The same uncropped artwork is used for the Windows icon group, taskbar and PWA.
const sizes = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256]
const ico = Buffer.alloc(6+16*sizes.length)
ico.writeUInt16LE(1,2)
ico.writeUInt16LE(sizes.length,4)
const chunks = [ico]
let offset = ico.length
for (const px of [...sizes,180,192,512]) {
  const png = await sharp('app-icon.svg', {density:192}).resize(px, px, {fit:'contain'}).ensureAlpha().png().toBuffer()
  if ([32,180,192,256,512].includes(px)) await writeFile(web+'/icon-'+px+'.png',png)
  if (!sizes.includes(px)) continue
  const i = 6+sizes.indexOf(px)*16
  ico[i]=ico[i+1]=px%256
  ico.writeUInt16LE(1,i+4)
  ico.writeUInt16LE(32,i+6)
  ico.writeUInt32LE(png.length,i+8)
  ico.writeUInt32LE(offset,i+12)
  chunks.push(png)
  offset+=png.length
}
await writeFile(web+'/linku.ico',Buffer.concat(chunks))
await build({
  entryPoints:['src/app.tsx'], outfile:web+'/app.js', target:'es2022',
  bundle:true, minify:true, jsx:'automatic', legalComments:'eof',external:['/*.woff2'],loader:{'.png':'dataurl'},
  define:{'process.env.NODE_ENV':'"production"',__LINKU_VERSION__:JSON.stringify(createRequire(import.meta.url)('../package.json').version)}
})
await build({entryPoints:['src/sw.ts'],outfile:web+'/sw.js',target:'es2022',bundle:true,minify:true})
// Keep optional, local-only parsers and syntax grammars off the launch path.
await copyFile('node_modules/pdfjs-dist/build/pdf.worker.min.mjs',web+'/pdf-worker.js')
await Promise.all(['reader','syntax'].map(name=>build({
  entryPoints:['src/'+name+'.ts'],outfile:web+'/'+name+'.js',format:'esm',target:'es2022',bundle:true,minify:true,legalComments:'eof'
})))
console.log('linku · web ready')
