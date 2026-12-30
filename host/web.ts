import os from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { start } from './server'

// The portable launcher uses the Node runtime bundled with Electron.
delete process.env.ELECTRON_RUN_AS_NODE
const portable = process.argv.includes('--open-browser') && process.platform === 'win32'
start({
  dir: process.env.BULLBEAR_DATA || path.join(os.homedir(), '.bullbear-web'),
  port: Number(process.env.BULLBEAR_PORT || 48731),
  publicUrl: process.env.BULLBEAR_PUBLIC_URL,
})
  .then((app) => {
    const printLink = () => console.log('仅限本人访问，勿分享启动链接\n' + app.url)
    if (!portable) return printLink()
    process.stdin.once('data', () => {
      process.stdin.pause()
      app.close()
    })
    if (process.env.BULLBEAR_TEST_HIDDEN === '1') return printLink()
    const shell = path.join(
      process.env.SystemRoot || 'C:\\Windows',
      'System32',
      'WindowsPowerShell',
      'v1.0',
      'powershell.exe'
    )
    execFile(
      shell,
      [
        '-NoProfile',
        '-NonInteractive',
        '-WindowStyle',
        'Hidden',
        '-Command',
        'Start-Process -FilePath $env:BULLBEAR_WEB_START',
      ],
      {
        windowsHide: true,
        env: { ...process.env, BULLBEAR_WEB_START: app.url },
        timeout: 10000,
      },
      (error) => {
        if (error) printLink()
      }
    )
    console.log('BullBear 已启动，按回车退出。')
  })
  .catch((error: unknown) => {
    const code = error instanceof Error && 'code' in error ? error.code : undefined
    console.error(
      code === 'EADDRINUSE'
        ? '端口已占用，请检查浏览器版是否已经启动。'
        : code === 'EPERM' || code === 'EACCES'
          ? '没有工作区写入权限，请检查目录或指定 BULLBEAR_DATA。'
          : '本机服务启动失败，请检查工作区和端口。'
    )
    process.exitCode = 1
  })
