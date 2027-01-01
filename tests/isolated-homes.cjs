// Adding a project now reads the local native indexes. Never consult the developer's real homes.
const path = require('node:path')
const root = path.join(require('node:os').tmpdir(), 'linku-test-' + require('node:crypto').randomUUID())
for (const key of ['CODEX_HOME', 'DSH_HOME', 'OPENCODE_DB']) process.env[key] = path.join(root, key)
