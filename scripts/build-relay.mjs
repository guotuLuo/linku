import { build } from 'esbuild'
import { copyFile, mkdir } from 'node:fs/promises'

const dir = 'build/relay'
await mkdir(dir, { recursive: true })
await build({
  entryPoints: ['relay/main.mjs'],
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  outfile: dir + '/server.cjs',
  external: ['bufferutil', 'utf-8-validate'],
  legalComments: 'eof',
})
await copyFile('node_modules/ws/LICENSE', dir + '/LICENSE-ws.txt')
