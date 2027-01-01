// Verify the actual release ZIP in a disposable installation. No release feed,
// real desktop shortcut, signing private key or existing workspace is used.
const fs = process.versions.electron ? require('original-fs') : require('node:fs')
const path = require('node:path')
const os = require('node:os')
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { spawnSync } = require('node:child_process')
const { windowsInstallation, macInstallation } = require('../build/host/update-platform')
const version = require('../package.json').version
const win = process.platform === 'win32'
const current = '0.0.1'
const mkdir = (dir) => fs.mkdirSync(dir, { recursive: true })
const noop = () => {}

async function verify(file, root, shell) {
  const name = path.basename(file)
  assert.equal(name, 'linku-' + version + '-' + (win ? 'win-x64' : 'mac-arm64') + '.zip')
  const digest = createHash('sha256')
  for await (const chunk of fs.createReadStream(file)) digest.update(chunk)
  const release = { name, version, notes: [], sha256: digest.digest('hex'), size: fs.statSync(file).size }
  const data = path.join(root, 'release', 'BullBear-Desktop-Data', 'fixture')
  mkdir(path.join(data, 'store'))
  const workspace = path.join(data, 'store/workspace.json')
  const marker = '{"threads":[{"id":"keep"}]}'
  fs.writeFileSync(workspace, marker)
  const launches = []
  const relaunch = (exe, args) => launches.push([exe, args])
  const busy = () => {
    throw new Error('busy')
  }
  const fail = () => {
    throw new Error('simulated restart failure')
  }
  let parent
  if (win) {
    const programs = path.join(root, 'Programs')
    const desktop = path.join(root, 'Desktop')
    const dir = path.join(programs, 'linku', current)
    parent = path.dirname(dir)
    mkdir(path.join(dir, 'runtime'))
    mkdir(desktop)
    const prior = path.join(dir, 'linku.exe')
    const exe = path.join(dir, 'runtime/linku.Host.exe')
    fs.writeFileSync(exe, 'previous')
    fs.writeFileSync(prior, 'launcher')
    const pointer = path.join(parent, 'portable-root.txt')
    fs.writeFileSync(pointer, path.dirname(data))
    const source = file.slice(0, -4)
    const helper = 'runtime/linku.Unpack.exe'
    fs.copyFileSync(path.join(source, helper), path.join(dir, helper))
    const links = [
      path.join(desktop, 'linku 工作台.lnk'),
      path.join(root, 'release', 'linku 工作台.lnk'),
      path.join(root, 'release', 'linku 本机 Codex.lnk'),
    ]
    for (const link of links) assert.ok(shell.writeShortcutLink(link, 'create', { target: prior, cwd: dir }))
    const options = { exe, shell, current, desktop, programs, appData: root, profile: data, relaunch }
    const env = windowsInstallation(options)
    assert.ok(env.onExit)
    const dest = path.join(parent, version)
    const next = path.join(dest, 'linku.exe')
    await assert.rejects(env.install(file, { ...release, sha256: '0'.repeat(64) }, noop, true), /验证/)
    await assert.rejects(env.install(file, release, busy, true), /busy/)
    assert.equal(fs.existsSync(dest), false)
    await assert.rejects(
      windowsInstallation({ ...options, relaunch: fail }).install(file, release, noop, true),
      /simulated restart/
    )
    for (const link of links) assert.equal(shell.readShortcutLink(link).target, prior)
    await env.install(file, release, noop, true)
    for (const link of links) {
      const after = shell.readShortcutLink(link)
      assert.equal(after.target, next)
      assert.equal(after.cwd, dest)
    }
    const upgraded = windowsInstallation({ ...options, current: version, exe: path.join(dest, 'runtime/linku.Host.exe') })
    upgraded.normalizeShortcuts()
    upgraded.normalizeShortcuts()
    for (const old of links.slice(0, 2)) {
      assert.equal(fs.existsSync(old), false)
      const currentLink = shell.readShortcutLink(path.join(path.dirname(old), 'linku.lnk'))
      assert.equal(currentLink.target, next)
      assert.equal(currentLink.description, 'linku')
    }
    assert.equal(shell.readShortcutLink(links[2]).target, next)
    assert.deepEqual(launches, [[next, ['--after-update']]])
    assert.equal(fs.readFileSync(pointer, 'utf8'), path.dirname(data))
    assert.equal(fs.readFileSync(exe, 'utf8'), 'previous')
    // Node's recursive readdir probes app.asar as a virtual directory in Electron.
    const list = (dir) =>
      fs.readdirSync(dir).flatMap((name) => {
        const child = path.join(dir, name)
        return fs.lstatSync(child).isDirectory() ? list(child) : [path.relative(source, child)]
      })
    const files = list(source)
    assert.ok(files.length > 80)
    for (const f of files) {
      const hash = (folder) =>
        createHash('sha256')
          .update(fs.readFileSync(path.join(folder, f)))
          .digest('hex')
      assert.equal(hash(dest), hash(source), f)
    }
    console.log(
      'Verified native extraction, guard, rollback, ' +
        files.length +
        ' files and three real fixture shortcuts'
    )
  } else {
    parent = path.join(root, 'Applications')
    const bundle = path.join(parent, 'linku.app')
    const exe = path.join(bundle, 'Contents/MacOS/linku')
    mkdir(path.dirname(exe))
    fs.writeFileSync(exe, 'previous')
    const options = { exe, current, relaunch }
    const env = macInstallation(options)
    assert.ok(env.onExit)
    await assert.rejects(env.install(file, release, busy, true), /busy/)
    assert.equal(fs.readFileSync(exe, 'utf8'), 'previous')
    await assert.rejects(
      macInstallation({ ...options, relaunch: fail }).install(file, release, noop, true),
      /simulated restart/
    )
    assert.equal(fs.readFileSync(exe, 'utf8'), 'previous')
    await env.install(file, release, noop, true)
    assert.deepEqual(launches, [[exe, []]])
    const backups = fs.readdirSync(parent).filter((x) => x.startsWith('.linku-backup-'))
    assert.equal(backups.length, 1)
    assert.equal(fs.readFileSync(path.join(parent, backups[0], 'Contents/MacOS/linku'), 'utf8'), 'previous')
    assert.ok(fs.statSync(exe).size > 1000)
    assert.equal(spawnSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', bundle]).status, 0)
    console.log('Verified native macOS update, signature, guard, rollback and backup')
  }
  assert.equal(fs.readFileSync(workspace, 'utf8'), marker)
  assert.equal(fs.readdirSync(parent).filter((f) => f.startsWith('.linku-update-')).length, 0)
}

async function check(file) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'bb-up-')))
  try {
    if (win) {
      const electron = process.env.LINKU_ELECTRON_TEST || require('electron')
      const result = spawnSync(electron, [__filename, file, root], {
        windowsHide: true,
        stdio: 'inherit',
        timeout: 180000,
      })
      if (result.error) throw result.error
      assert.equal(result.status, 0)
    } else if (process.platform === 'darwin') await verify(file, root)
    else throw Error('Run the ZIP check on Windows x64 or macOS arm64')
  } finally {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 })
  }
}
module.exports = { check }
if (require.main === module || (process.versions.electron && process.argv[1] === __filename)) {
  const file = path.resolve(process.argv[2])
  if (process.versions.electron) {
    const { app, shell } = require('electron')
    console.log('Checking Windows update in isolated Electron profile')
    const root = process.argv[3]
    assert.equal(path.dirname(root).toLowerCase(), fs.realpathSync.native(os.tmpdir()).toLowerCase())
    assert.match(path.basename(root), /^bb-up-[a-zA-Z0-9]{6}$/)
    assert.deepEqual(fs.readdirSync(root), [])
    app.setPath('userData', path.join(root, 'test-user'))
    app
      .whenReady()
      .then(() => verify(file, root, shell))
      .then(
        () => app.quit(),
        (err) => {
          console.error(err)
          app.exit(1)
        }
      )
  } else
    check(file).catch((err) => {
      console.error(err)
      process.exitCode = 1
    })
}
