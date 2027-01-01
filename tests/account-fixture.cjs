const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const vault = {
  encryptString(value) {
    return Buffer.from(Buffer.from(value).toString('base64'))
  },
  decryptString(bytes) {
    return Buffer.from(bytes.toString(), 'base64').toString()
  },
}
const origin = 'https://example-fixture.supabase.co'
const publishable = 'sb_publishable_' + 'fixture'.repeat(4)
const expires = () => Math.floor(Date.now() / 1000) + 1800

function cloudMock() {
  let phoneUser
  const directory = new Map()
  let provider = 'google',
    verifier,
    record
  const user = () => ({
    id: '03332dc1-1694-4d7f-b705-3b1e2863f157',
    email: 'demo@example.invalid',
    app_metadata: { provider },
  })
  const traffic = []
  const account = {
    async open(value) {
      const url = new URL(value)
      assert.equal(url.origin, origin)
      assert.equal(url.pathname, '/auth/v1/authorize')
      assert.equal(url.searchParams.get('code_challenge_method').toLowerCase(), 's256')
      verifier = url.searchParams.get('code_challenge')
      provider = url.searchParams.get('provider')
      const local = new URL(url.searchParams.get('redirect_to'))
      assert.equal(local.hostname, '127.0.0.1')
      assert.equal(local.protocol, 'http:')
      assert.ok(local.port)
      assert.match(local.pathname, /^\/linku\/[0-9a-f]{48}$/)
      assert.equal((await fetch(local.origin + '/linku/invalid?code=badcode')).status, 404)
      const result = await fetch(local.href + '?code=one-time-test-code')
      assert.equal(result.headers.get('cache-control'), 'no-store')
      assert.doesNotMatch(await result.text(), /one-time-test-code/)
    },
    async request(target, init) {
      const url = new URL(target)
      assert.equal(url.origin, origin)
      assert.equal(init.redirect, 'error')
      assert.equal(init.credentials, 'omit')
      assert.equal(init.headers.get('apikey'), publishable)
      const name = url.pathname
      traffic.push([name, init.method])
      if (name === '/auth/v1/settings') return Response.json({ external: { google: true, apple: true } })
      if (name === '/auth/v1/token') {
        const body = JSON.parse(init.body)
        if (url.searchParams.get('grant_type') === 'pkce') {
          assert.equal(body.auth_code, 'one-time-test-code')
          assert.equal(crypto.createHash('sha256').update(body.code_verifier).digest('base64url'), verifier)
        } else {
          assert.equal(url.searchParams.get('grant_type'), 'refresh_token')
          assert.equal(body.refresh_token, 'refresh-only')
        }
        return Response.json({
          access_token: phoneUser ? 'phone-only' : 'access-only',
          token_type: 'bearer',
          refresh_token: 'refresh-only',
          expires_in: 1800,
          expires_at: expires(),
          user: phoneUser || user(),
        })
      }
      if (init.headers.get('authorization') === 'Bearer phone-only') {
        if (name === '/auth/v1/user') return Response.json(phoneUser)
        assert.equal(name, '/auth/v1/logout')
        assert.equal(url.searchParams.get('scope'), 'local')
        return new Response(null, { status: 204 })
      }
      assert.equal(init.headers.get('authorization'), 'Bearer access-only')
      if (name === '/auth/v1/user') return Response.json(user())
      if (name === '/auth/v1/logout') {
        assert.equal(url.searchParams.get('scope'), 'local')
        return new Response(null, { status: 204 })
      }
      if (name === '/rest/v1/linku_phone_directory') {
        const p = url.searchParams
        if (init.method === 'POST') {
          assert.equal(init.headers.get('prefer'), 'resolution=merge-duplicates,return=representation')
          assert.equal(p.get('on_conflict'), 'owner,slot')
          const row = JSON.parse(init.body)
          assert.equal(row.owner, user().id)
          assert.deepEqual(Object.keys(row).sort(), [
            'desktop_key',
            'expires_at',
            'invitation',
            'owner',
            'phone_key',
            'platform',
            'relay',
            'slot',
          ])
          assert.equal(row.phone_key, null)
          assert.match(row.desktop_key, /^[A-Za-z0-9_-]{87}$/)
          directory.set(row.slot, row)
          return Response.json([row])
        }
        assert.equal(p.get('owner'), 'eq.' + user().id)
        const row = directory.get(p.get('slot').slice(3))
        if (!row || p.get('invitation') !== 'eq.' + row.invitation) return Response.json([])
        if (init.method === 'DELETE') directory.delete(row.slot)
        else assert.equal(init.method, 'GET')
        return Response.json([row])
      }
      assert.equal(name, '/rest/v1/linku_profiles')
      if (init.method !== 'POST') {
        assert.equal(url.searchParams.get('owner'), 'eq.' + user().id)
        const requested = url.searchParams.get('revision')
        if (!record || (requested && requested !== 'eq.' + record.revision)) return Response.json([])
      }
      if (init.method === 'POST' || init.method === 'PATCH') {
        const body = JSON.parse(init.body)
        if (init.method === 'POST') {
          if (record) return new Response(null, { status: 409 })
          assert.equal(body.owner, user().id)
        }
        assert.match(body.content, /^linku-profile-v1\./)
        assert.doesNotMatch(
          init.body,
          /工作台用户|private-project|private-token|private-chat|example passphrase/
        )
        record = body
      }
      const output = record
      if (init.method === 'DELETE') record = undefined
      return Response.json([output])
    },
  }
  function phoneBrowser(value, same = true) {
    const url = new URL(value)
    assert.equal(url.origin, origin)
    assert.equal(url.pathname, '/auth/v1/authorize')
    assert.equal(url.searchParams.get('redirect_to'), 'linku://phone/sign-in')
    assert.equal(url.searchParams.get('provider'), provider)
    assert.equal(url.searchParams.get('code_challenge_method').toLowerCase(), 's256')
    verifier = url.searchParams.get('code_challenge')
    phoneUser = user()
    // An identical e-mail must not resolve to the wrong subject.
    if (!same) phoneUser.id = '03332dc1-1694-4d7f-b705-3b1e2863f158'
    return 'one-time-test-code'
  }
  return { account, traffic, phoneBrowser, directory }
}

module.exports = { cloudMock, origin, publishable, vault }
