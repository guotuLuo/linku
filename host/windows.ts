import { spawn } from 'node:child_process'
import path from 'node:path'
import os from 'node:os'
import { createInterface } from 'node:readline'
import { start } from './server'
import type { ChooseDirectory } from './types'

// For the installed Node entry, the shell owns the single-instance lock and selects
// the same per-user store as the bundled entry. The two ends use private stdio pipes.
delete process.env.ELECTRON_RUN_AS_NODE
const external = process.argv.includes('--desktop')
const windowProcess = external
  ? spawn(path.resolve(__dirname, '..', 'BullBear.exe'), ['--node-window'], {
      stdio: ['pipe', 'pipe', 'inherit'],
      windowsHide: process.env.BULLBEAR_TEST_HIDDEN === '1',
    })
  : undefined
const output = windowProcess?.stdin || process.stdout
const input = createInterface({ input: windowProcess?.stdout || process.stdin, crlfDelay: Infinity })
let server: Awaited<ReturnType<typeof start>> | undefined
let closed = false
let started = false
let pending: ((directory: string | null) => void) | undefined

const chooseDirectory: ChooseDirectory = async (kind) => {
  if (closed || pending) return null
  return new Promise((resolve) => {
    pending = resolve
    output.write('pick ' + kind + '\n')
  })
}
function close() {
  if (closed) return
  closed = true
  pending?.(null)
  server?.close()
  input.close()
  windowProcess?.stdin.end()
}
async function main(dir: string) {
  if (started || closed) return
  started = true
  try {
    if (!dir || !path.isAbsolute(dir)) throw Error('Missing desktop profile')
    server = await start({
      dir: path.join(dir, 'store'),
      desktopDir:
        process.env.BULLBEAR_TEST_HIDDEN === '1'
          ? path.join(dir, 'test-desktop')
          : process.env.BULLBEAR_DESKTOP || path.join(os.homedir(), 'Desktop'),
      port: Number(process.env.BULLBEAR_PORT || 0),
      publicUrl: process.env.BULLBEAR_PUBLIC_URL,
      chooseDirectory,
    })
    if (closed) return server.close()
    output.write(server.url + '\n')
  } catch (error: unknown) {
    const code = error instanceof Error && 'code' in error ? error.code : undefined
    output.write(code === 'EADDRINUSE' ? 'port\n' : 'failed\n')
    process.exitCode = 1
    close()
  }
}
input.on('line', (line) => {
  if (external && !started) {
    if (line.startsWith('profile ')) void main(Buffer.from(line.slice(8), 'base64').toString('utf8'))
    else close()
    return
  }
  const resolve = pending
  pending = undefined
  resolve?.(line ? Buffer.from(line, 'base64').toString('utf8') : null)
})
input.once('close', close)
output.once('error', close)
windowProcess?.once('error', () => {
  console.error('无法打开 BullBear.exe，请重新完整解压程序。')
  process.exitCode = 1
  close()
})
windowProcess?.once('exit', (code) => {
  if (code !== 0) process.exitCode = 1
  close()
})
if (!external) {
  if (process.stdout.isTTY || process.stdin.isTTY || !process.env.BULLBEAR_DATA) {
    process.exitCode = 1
    close()
  } else void main(process.env.BULLBEAR_DATA)
}
