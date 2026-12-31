// Run after npm run build. Observe only names declared in Api and status
// classes in disposable test processes. Never record URLs, headers or bodies.
'use strict'
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { channel } = require('node:diagnostics_channel')
const root = path.resolve(__dirname, '..')

function routes() {
  const ts = require('typescript')
  const file = path.join(root, 'shared/contracts.ts')
  const ast = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest)
  const api = ast.statements.find((node) => ts.isInterfaceDeclaration(node) && node.name.text === 'Api')
  if (!api?.members.length) throw Error('Missing API contract')
  return api.members
    .map((member) => {
      if (!ts.isPropertySignature(member) || !member.name?.text) throw Error('Unsupported API declaration')
      return member.name.text
    })
    .sort()
}

function collect(dir) {
  const counts = new Map()
  const allowed = new Set(JSON.parse(process.env.LINKU_TEST_ROUTES))
  channel('http.server.response.finish').subscribe(({ request, response }) => {
    if (request.method !== 'POST') return
    const name = /^\/api\/([a-z0-9-]+)$/.exec(request.url)?.[1]
    if (
      !allowed.has(name) ||
      response.statusCode < 200 ||
      (response.statusCode >= 300 && response.statusCode < 400)
    )
      return
    const row = counts.get(name) || [0, 0, 0]
    row[response.statusCode >= 500 ? 2 : response.statusCode >= 400 ? 1 : 0]++
    counts.set(name, row)
  })
  process.once('exit', () => {
    if (!counts.size) return
    const file = path.join(dir, require('node:crypto').randomUUID() + '.json')
    fs.writeFileSync(file, JSON.stringify(Object.fromEntries(counts)), { flag: 'wx' })
  })
}

function verify() {
  const names = routes()
  const result = Object.fromEntries(names.map((name) => [name, [0, 0, 0]]))
  const report = path.join(root, 'build', 'route-coverage.json')
  if (!fs.existsSync(path.join(root, 'build', 'host', 'server.js'))) throw Error('Run npm run build first')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'linku-route-check-'))
  const tests = fs
    .readdirSync(path.join(root, 'tests'))
    .filter((f) => f.endsWith('.test.cjs'))
    .sort()
  const scenarios = [
    ['--test', ...tests.map((name) => path.join('tests', name))],
    ['scripts/interaction.cjs'],
    ['scripts/account-ui.cjs'],
    ['scripts/smoke.cjs', '--operations'],
    ['scripts/smoke.cjs', '--desk'],
    ['scripts/smoke.cjs'],
  ]
  try {
    for (const args of scenarios) {
      const child = spawnSync(process.execPath, ['--require', __filename, ...args], {
        cwd: root,
        stdio: 'inherit',
        windowsHide: true,
        env: { ...process.env, LINKU_TEST_COUNT_DIR: dir, LINKU_TEST_ROUTES: JSON.stringify(names) },
      })
      if (child.error) throw child.error
      if (child.status !== 0) throw Error('Check failed: ' + args.join(' '))
    }
    for (const name of fs.readdirSync(dir)) {
      const rows = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'))
      for (const [route, counts] of Object.entries(rows)) counts.forEach((n, i) => (result[route][i] += n))
    }
    const missing = names.filter((name) => !result[name][0])
    const summary = {
      covered: names.length - missing.length,
      total: names.length,
      missing,
      columns: ['success', 'clientError', 'serverError'],
      routes: result,
    }
    fs.writeFileSync(report, JSON.stringify(summary, null, 2) + '\n')
    console.log('Local API success paths: ' + summary.covered + '/' + summary.total)
    if (missing.length) throw Error('No successful request for: ' + missing.join(', '))
  } finally {
    for (const file of fs.readdirSync(dir)) {
      if (/^[a-f0-9-]+\.json$/.test(file)) fs.unlinkSync(path.join(dir, file))
    }
    fs.rmdirSync(dir)
  }
}

if (require.main === module) verify()
else if (process.env.LINKU_TEST_COUNT_DIR && process.env.LINKU_TEST_ROUTES)
  collect(process.env.LINKU_TEST_COUNT_DIR)
