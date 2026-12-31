import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { routeFor, codexEvents } from './codex-run'
import { usage, toolEvent, harnessTools } from './workspace'
import { projectTurn } from './project-codex'
import { chatDirectory, prepareCodex, privateDirectory, sessionScope } from './codex-runtime'
import { dshRuntime } from './dsh'
import { dshImages } from './dsh-images'
import { copyRollout, directoryKey, validHarnessId } from './native-project'

import { createInterface } from 'node:readline'
import { engines, efforts, type Engine, type Effort, type Usage } from '../shared/contracts'
import type { Executable, Installed, RunOptions, Connection } from './types'
import type { AgentItem, TokenCounts, HarnessEvent } from './workspace'

// A Finder-launched Electron app gets a bare PATH. Add the usual macOS install
// locations and version-manager bins after the caller's PATH so the three CLIs
// and their Node runtime stay discoverable without changing shell configuration.
export function macPath(env: NodeJS.ProcessEnv = process.env): string {
  const home = env.HOME || os.homedir()
  const dirs = [
    '/opt/homebrew/bin',
    '/opt/homebrew/sbin',
    '/usr/local/bin',
    '/usr/local/sbin',
    '/opt/local/bin',
    path.join(home, '.local/bin'),
    path.join(home, '.npm-global/bin'),
    path.join(home, '.opencode/bin'),
    path.join(home, '.volta/bin'),
    path.join(home, '.bun/bin'),
    path.join(home, 'Library/pnpm'),
    path.join(home, '.asdf/shims'),
    path.join(home, '.local/share/mise/shims'),
    path.join(home, '.proto/shims'),
    path.join(home, '.cargo/bin'),
    path.join(home, '.fnm/aliases/default/bin'),
  ]
  for (const root of [
    path.join(home, '.nvm/versions/node'),
    path.join(home, 'Library/Application Support/fnm/node-versions'),
  ]) {
    try {
      const versions = fs
        .readdirSync(root)
        .filter((version) => /^v?\d/.test(version))
        .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
      for (const version of versions)
        dirs.push(path.join(root, version, 'bin'), path.join(root, version, 'installation/bin'))
    } catch {
      /* optional version manager */
    }
  }
  const inherited = (env.PATH || '').split(path.delimiter).filter(Boolean)
  return [...new Set([...inherited, ...dirs])].join(path.delimiter)
}

export function preparePath(env: NodeJS.ProcessEnv = process.env) {
  if (process.platform === 'darwin') env.PATH = macPath(env)
}

function detect(env = process.env): Installed {
  const win = process.platform === 'win32'
  const mac = process.platform === 'darwin'
  const home = env.HOME || os.homedir()
  const find = (file: string, envName: string, candidates: string[]) => {
    const names = [
      env[envName],
      ...candidates,
      ...(env.PATH || '')
        .split(path.delimiter)
        .filter(Boolean)
        .map((dir) => path.join(dir, win ? file + '.exe' : file)),
    ]
    return (
      names.find((p) => p && path.isAbsolute(p) && fs.statSync(p, { throwIfNoEntry: false })?.isFile()) ||
      null
    )
  }
  const modules = win
    ? [path.join(env.APPDATA || home, 'npm/node_modules')]
    : [
        ...(mac ? ['/opt/homebrew/lib/node_modules', '/usr/local/lib/node_modules'] : []),
        path.join(home, '.npm-global/lib/node_modules'),
        path.join(home, '.npm/lib/node_modules'),
      ]
  const codex = find('codex', 'BULLBEAR_CODEX', [
    ...(win
      ? [
          path.join(
            modules[0],
            '@openai/codex/node_modules/@openai/codex-win32-x64/vendor/x86_64-pc-windows-msvc/bin/codex.exe'
          ),
        ]
      : modules.map((dir) => path.join(dir, '@openai/codex/bin/codex.js'))),
  ])
  const opencode = find('opencode', 'BULLBEAR_OPENCODE', [
    ...modules.map((dir) => path.join(dir, 'opencode-ai/bin/opencode.exe')),
    ...(mac ? [path.join(home, '.opencode/bin/opencode')] : []),
  ])
  const dsh = find('dsh', 'BULLBEAR_DSH', [
    ...modules.map((dir) => path.join(dir, '@deepseek-ai/dsh/lib/bin.js')),
  ])
  const node = find('node', 'BULLBEAR_NODE', [])
  let deep: Executable | null = dsh ? { exe: dsh } : null
  if (!deep && win) {
    const dshDir = path.join(env.LOCALAPPDATA || home, 'Programs/DeepSeek Harness')
    const desktop = path.join(dshDir, 'DeepSeek Harness.exe')
    if (fs.existsSync(desktop) && fs.existsSync(path.join(dshDir, 'resources/app.asar'))) {
      deep = {
        exe: desktop,
        prefix: [
          '--expose-internals',
          path.join(
            dshDir,
            'resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js'
          ),
        ],
        env: { ELECTRON_RUN_AS_NODE: '1' },
      }
    }
  }
  if (!deep && mac) {
    for (const app of [
      '/Applications/DeepSeek Harness.app',
      path.join(home, 'Applications/DeepSeek Harness.app'),
    ]) {
      const exe = path.join(app, 'Contents/MacOS/DeepSeek Harness')
      const cli = [
        'Contents/Resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js',
        'Contents/Resources/app/dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js',
      ]
        .map((suffix) => path.join(app, suffix))
        .find((file) => fs.existsSync(file))
      if (fs.existsSync(exe) && cli) {
        deep = { exe, prefix: ['--expose-internals', cli], env: { ELECTRON_RUN_AS_NODE: '1' } }
        break
      }
    }
  }
  if (!deep && node) {
    for (const base of modules.map((dir) => path.join(dir, '@deepseek-ai/dsh'))) {
      try {
        const { bin } = JSON.parse(fs.readFileSync(path.join(base, 'package.json'), 'utf8'))
        const cli = path.join(base, typeof bin === 'string' ? bin : bin.dsh)
        if (fs.existsSync(cli)) {
          deep = { exe: node, prefix: [cli] }
          break
        }
      } catch {}
    }
  }
  return { Codex: codex ? { exe: codex } : null, OpenCode: opencode ? { exe: opencode } : null, DSH: deep }
}

// All path and profile settings are resolved by the host, never passed as raw shell arguments.
function invocation(
  name: Engine,
  out: string,
  effort: Effort = 'default',
  { config = {}, project, recentDir, write = false, patch, dshSession, openSession, images }: RunOptions = {}
) {
  const { model, provider, profile } = config
  switch (name) {
    case 'Codex':
      return [
        'exec',
        '--json',
        '--ephemeral',
        '--skip-git-repo-check',
        '--sandbox',
        project && write ? 'workspace-write' : 'read-only',
        '--disable',
        'apps',
        '--disable',
        'plugins',
        ...(!project ? ['--disable', 'shell_tool'] : []),
        ...(profile ? ['--profile', profile] : []),
        ...(provider ? ['-c', 'model_provider=' + JSON.stringify(provider)] : []),
        ...(model ? ['--model', model] : []),
        ...(config.serviceTier ? ['--service-tier', config.serviceTier] : []),
        '--web-search',
        'disabled',
        '--no-read-memories',
        '--no-subagents',
        '--color',
        'never',
        ...(effort !== 'default' && efforts.includes(effort) ? ['--effort', effort] : []),
        '--output-last-message',
        out,
        '-',
      ]
    case 'OpenCode':
      return [
        'run',
        '--pure',
        '--agent',
        (project || recentDir) && write ? 'build' : 'plan',
        ...(openSession?.existing ? ['--session', openSession.existing.id] : []),
        '--format',
        'json',
        ...(model ? ['--model', provider ? provider + '/' + model : model] : []),
      ]
    case 'DSH': {
      const patches = (patch ? [patch].flat() : []).flatMap((file) => ['--patch', file])
      if (images?.length) return ['--profile', 'acp', ...patches]
      return [
        '--profile',
        'headless',
        ...patches,
        '--permission-mode',
        (project || recentDir) && write ? 'workspace-write' : 'read-only',
        ...(recentDir && write ? ['--add-dir', recentDir] : []),
        ...(dshSession?.existing ? ['--session-id', dshSession.existing.id] : []),
        '--json',
        '-',
      ]
    }
    default:
      throw Error('未知引擎')
  }
}
function extract(name: Engine, text: string, out: string) {
  if (name === 'Codex') return fs.readFileSync(out, 'utf8').trim()
  const parts = []
  for (const line of text.split(/\r?\n/)) {
    try {
      const event = JSON.parse(line)
      if (name === 'DSH' && event.type === 'final' && typeof event.text === 'string') return event.text.trim()
      if (event.type === 'text' && typeof event.part?.text === 'string') parts.push(event.part.text)
    } catch {}
  }
  return parts.join('\n').trim()
}
function run(
  spec: Executable | null,
  name: Engine,
  input: string,
  signal: AbortSignal,
  {
    progress = () => {},
    effort = 'default',
    config = {},
    project,
    recentDir: target,
    write = false,
    approve,
    askUser,
    session,
    dshSession,
    openSession,
    images,
    registerSteer,
    disablePowerShell,
  }: RunOptions = {}
): Promise<string> {
  if (!spec) return Promise.reject(Error(name + ' 未安装或路径未配置'))
  const recentDir = !project && write ? target : undefined
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bullbear-'))
  const output = path.join(dir, 'reply.txt')
  const cleanup = () => fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 3 }).catch(() => {})
  return new Promise((resolve, reject) => {
    const env = { ...process.env }
    const codex = name === 'Codex',
      network: Connection = codex ? routeFor(env) : {}
    if (network.options) {
      for (const key of Object.keys(env)) if (/^no_proxy$/i.test(key)) delete env[key]
      Object.assign(env, network.options)
    }
    for (const key of Object.keys(env))
      if (/^BULLBEAR_/i.test(key) || key === 'ELECTRON_RUN_AS_NODE') delete env[key]
    let chatDir = dir
    let runtime
    try {
      if (codex) {
        config = { ...config, home: config.home || env.CODEX_HOME || path.join(os.homedir(), '.codex') }
        env.CODEX_HOME = config.home
        if (session && !project) chatDir = chatDirectory(session.store)
        runtime = prepareCodex(env, config, session)
        if (session?.linkOnly && session.existing?.storage === 'local') {
          if (!project || runtime)
            throw Error('当前无法写入本机 Codex，请退出后用「linku 工作台」快捷方式打开。')
          try {
            copyRollout(session.store, config.home!, session.existing.scope, session.existing.id, project)
          } catch {
            throw Error('无法复制原会话，请核对原账号、项目和目录权限。已有记录未被覆盖。')
          }
        }
      }
    } catch (e) {
      cleanup()
      reject(e instanceof Error && !('code' in e) ? e : Error('无法创建 Codex 临时工作区'))
      return
    }
    if (codex && (project || recentDir || runtime || session || images?.length)) {
      progress({ phase: 'starting', network: network.name })
      projectTurn(spec, input, signal, {
        project: project || { id: '', name: '', dir: recentDir || chatDir },
        recentDir,
        chatOnly: !project,
        runtime,
        session,
        images,
        registerSteer,
        write,
        config,
        effort,
        progress,
        approve,
        askUser,
        env,
        network: network.name,
      })
        .then(resolve, reject)
        .finally(cleanup)
      return
    }
    if (name === 'OpenCode') {
      // Keep the original session cwd. OpenCode checks external directories against absolute globs.
      const folder = recentDir?.replaceAll('\\', '/')
      if (folder && /[*?]/.test(folder)) {
        cleanup()
        reject(Error('OpenCode 不支持该目录名，请更换文件夹。'))
        return
      }
      env.OPENCODE_CONFIG_CONTENT = JSON.stringify({
        permission: {
          '*': 'deny',
          ...(project || recentDir ? { read: 'allow', glob: 'allow', grep: 'allow', list: 'allow' } : {}),
          ...((project || recentDir) && write ? { edit: 'allow' } : {}),
          external_directory: folder ? { '*': 'deny', [folder]: 'allow', [folder + '/**']: 'allow' } : 'deny',
          bash: 'deny',
          task: 'deny',
        },
        ...(config.disabled?.length
          ? { mcp: Object.fromEntries(config.disabled.map((name) => [name, { enabled: false }])) }
          : {}),
        share: 'disabled',
      })
    }
    let patch
    let persistence: ReturnType<typeof dshRuntime>['persistence']
    let cwd = dir
    let openScope = ''
    if (name === 'OpenCode' && openSession) {
      try {
        if (!project) cwd = privateDirectory(openSession.store, 'opencode-chat')
        openScope = sessionScope(project?.dir || cwd, config)
        const prior = openSession.existing
        if (prior && (prior.scope !== openScope || !/^ses_[a-zA-Z0-9_-]{5,96}$/.test(prior.id)))
          throw Error('OpenCode 项目或配置已变化，无法续接。')
      } catch (e) {
        cleanup()
        reject(e)
        return
      }
    }
    const imageTurn = name === 'DSH' && !!images?.length
    if (name === 'DSH') {
      try {
        if (dshSession?.chatOnly) cwd = privateDirectory(dshSession.store, 'dsh-chat')
        const runtime = dshRuntime(dir, {
          config,
          imageTurn,
          recentDir,
          disablePowerShell: disablePowerShell || !!recentDir,
          session: dshSession,
          projectDir: project?.dir || (dshSession?.chatOnly ? cwd : undefined),
        })
        persistence = runtime.persistence
        env.DSH_HOME = runtime.home
        if (recentDir) {
          // DSH grants its OS temp directory alongside workspace-write. Give this turn its own.
          const temp = path.join(dir, 'scratch')
          fs.mkdirSync(temp, { mode: 0o700 })
          env.TEMP = env.TMP = env.TMPDIR = temp
        }
        if (imageTurn)
          env.DSH_PERMISSION_MODE = (project || recentDir) && write ? 'workspace-write' : 'read-only'
        patch = runtime.patches
        if (!dshSession?.chatOnly) {
          cwd = path.join(dir, 'work')
          fs.mkdirSync(cwd)
        }
      } catch (e) {
        cleanup()
        reject(e instanceof Error && !('code' in e) ? e : Error('无法创建 DSH 临时模型配置'))
        return
      }
    }
    progress({ phase: 'starting', network: network.name })
    let cp
    try {
      const attachments =
        name === 'OpenCode'
          ? (images || []).flatMap((img, i) => {
              const [meta, body] = img.split(',')
              const file = path.join(dir, 'image' + i + '.' + meta.split('/')[1].split(';')[0])
              fs.writeFileSync(file, Buffer.from(body, 'base64'), { mode: 0o600 })
              return ['--file', file]
            })
          : []
      cp = spawn(
        spec.exe,
        [
          ...(spec.prefix || []),
          ...invocation(name, output, effort, {
            config,
            project,
            recentDir,
            write,
            patch,
            dshSession,
            openSession,
            images,
          }),
          ...attachments,
        ],
        {
          cwd: project?.dir || cwd,
          windowsHide: true,
          env: { ...env, ...spec.env },
          shell: false,
          stdio: ['pipe', 'pipe', codex ? 'pipe' : 'ignore'],
        }
      )
    } catch {
      cleanup()
      reject(Error('无法启动 ' + name + '，请检查安装路径'))
      return
    }
    if (!cp.stdin || !cp.stdout) {
      cp.kill()
      cleanup()
      reject(Error('无法连接 ' + name))
      return
    }
    let stdout = '',
      received = 0,
      done = false,
      closed = false,
      timer: NodeJS.Timeout
    const finish = (text: string, err?: string) => {
      if (done) return
      done = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', cancel)
      if (text) resolve(text.slice(0, 30000))
      else reject(Error(err || name + ' 没有返回有效答复，请在本机检查登录、默认模型和 CLI 版本。'))
    }
    const kill = () => {
      if (!closed && cp.pid && cp.exitCode === null) {
        if (process.platform === 'win32') {
          const child = spawn(
            path.join(process.env.SystemRoot || 'C:\\Windows', 'System32/taskkill.exe'),
            ['/PID', String(cp.pid), '/T', '/F'],
            { windowsHide: true, stdio: 'ignore' }
          )
          child.on('error', () => cp.kill())
          child.on('exit', (code) => {
            if (code !== 0 && !closed) cp.kill()
          })
        } else cp.kill()
      }
    }
    const stop = (why: string) => {
      if (!done) {
        finish('', why)
        kill()
      }
    }
    const cancel = () => stop('已停止')
    timer = setTimeout(
      () => stop('等待 ' + name + ' 回复超时，请检查连接后重试。'),
      project ? 600000 : 150000
    )
    const events = codex
      ? codexEvents(
          network.name,
          progress,
          (text) => {
            // Codex may keep MCP processes alive for seconds after its last public event.
            finish(text)
            if (!closed) timer = setTimeout(kill, 12000)
          },
          stop
        )
      : null
    signal?.addEventListener('abort', cancel, { once: true })
    if (signal?.aborted) cancel()
    let openId = openSession?.existing?.id
    let dshId: string | undefined
    if (!codex && !imageTurn) {
      const harness = harnessTools()
      const totals: Usage = { input: 0, output: 0, cached: 0, reasoning: 0, total: 0 }
      createInterface({ input: cp.stdout }).on('line', (line) => {
        if (done) return
        let x: HarnessEvent & {
          sessionID?: string
          sessionId?: string
          cwd?: string
          part?: AgentItem & { tokens?: TokenCounts }
          usage?: TokenCounts
        }
        try {
          x = JSON.parse(line)
        } catch {
          return
        }
        if (name === 'OpenCode' && openSession && x.sessionID) {
          if (!/^ses_[a-zA-Z0-9_-]{5,96}$/.test(x.sessionID) || (openId && openId !== x.sessionID))
            return stop('OpenCode 返回的会话不匹配。')
          if (!openId) {
            openId = x.sessionID
            try {
              openSession.bind({ id: openId, storage: 'native', scope: openScope })
            } catch {
              return stop('无法保存 OpenCode 会话关联。')
            }
          }
        }
        if (name === 'DSH' && persistence && dshSession && x.type === 'session') {
          const id = x.sessionId
          if (
            !validHarnessId(id) ||
            typeof x.cwd !== 'string' ||
            directoryKey(x.cwd) !== directoryKey(project?.dir || cwd) ||
            (dshSession.existing && id !== dshSession.existing.id) ||
            (dshId && dshId !== id)
          ) {
            stop('DSH 返回的会话或项目不匹配，已停止。')
            return
          }
          dshId = id
          if (!dshSession.existing) {
            const { storage, scope } = persistence
            try {
              dshSession.bind({ id, storage, scope })
            } catch {
              stop('无法保存 DSH 会话关联。')
              return
            }
          }
        }
        const counts = x.type === 'step_finish' ? x.part?.tokens : x.type === 'status' ? x.usage : null
        if (counts) {
          const delta = usage(counts)
          for (const key of ['input', 'output', 'cached', 'reasoning', 'total'] as const)
            totals[key] = (totals[key] || 0) + (delta[key] || 0)
          progress({ usage: { ...totals } })
        }
        const tool = name === 'DSH' ? harness(x) : x.type === 'tool_use' ? toolEvent(x.part) : null
        if (tool) progress({ tool })
        if (['step_start', 'status'].includes(x.type)) progress({ phase: 'thinking' })
      })
    }
    cp.stdout.setEncoding('utf8')
    cp.stdout.on('data', (s) => {
      if (done) return
      received += s.length
      if (received > 4_000_000) {
        stop('响应过长，已停止')
        return
      }
      if (events) events.data(s)
      else if (!imageTurn) stdout += s
    })
    if (events && cp.stderr) {
      let rest = ''
      cp.stderr.setEncoding('utf8')
      cp.stderr.on('data', (chunk) => {
        if (done) return
        const lines = (rest + chunk).split(/\r?\n/)
        rest = (lines.pop() || '').slice(-2000)
        for (const line of lines) events.diagnostic(line)
      })
      cp.stderr.on('end', () => {
        if (!done && rest) events.diagnostic(rest)
      })
    }
    let imageError: (() => string) | undefined
    let imageResult: { text: string; error?: string } | undefined
    cp.on('error', () => finish('', '无法启动 ' + name + '，请检查安装路径'))
    cp.on('close', (code) => {
      closed = true
      clearTimeout(timer)
      if (imageTurn) {
        finish(imageResult?.text || '', imageResult?.error || imageError?.())
        cleanup()
        return
      }
      const error = events && !done ? events.finish() : ''
      let answer = ''
      if (!done && code === 0)
        try {
          answer = extract(name, stdout, output)
        } catch {}
      const missing = !!persistence && !dshId && !answer
      finish(
        answer,
        error ||
          (missing && dshSession?.existing ? '无法续接 DSH 会话，请确认原会话仍在当前项目中。' : undefined)
      )
      cleanup()
    })
    const stdin = cp.stdin
    stdin.on('error', () => {})
    if (imageTurn && images && !done) {
      imageError = dshImages(stdin, cp.stdout, {
        cwd: project?.dir || cwd,
        provider: config.provider!,
        model: config.model || config.base!,
        previous: dshSession?.existing?.id,
        bind(id) {
          if (persistence && dshSession)
            dshSession.bind({ id, scope: persistence.scope, storage: persistence.storage })
        },
        input,
        images,
        signal,
        progress,
        complete(text, error) {
          if (done || imageResult) return
          imageResult = { text, error }
          // EOF lets DSH flush the session before we release the queue.
          stdin.end()
          clearTimeout(timer)
          timer = setTimeout(kill, 6000)
        },
      })
    } else if (!done) stdin.end(input, 'utf8')
  })
}
export { engines, detect, run, invocation, extract, efforts }
