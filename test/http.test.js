import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { randomBytes } from 'node:crypto'
import { request } from 'node:http'
import { createLab } from '../server/http.js'

const credentials = () => ({
  name: 'lab_' + randomBytes(6).toString('hex'),
  password: randomBytes(24).toString('hex'),
})

async function fixture(t) {
  let clock = 1_000_000
  const server = createLab({ now: () => clock })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const { port } = server.address()
  const host = `localhost:${port}`
  const origin = `http://${host}`

  function send(path, { method = 'POST', headers, data = {}, raw, chunked = false } = {}) {
    return new Promise((resolve, reject) => {
      const req = request({
        host: '127.0.0.1', port, path, method, agent: false,
        headers: { host, origin, 'content-type': 'application/json', ...headers },
      }, res => {
        let body = ''
        res.on('data', chunk => { body += chunk })
        res.on('end', () => {
          const cookie = res.headers['set-cookie']?.[0]
          resolve({
            status: res.statusCode, headers: res.headers, cookie: cookie?.split(';')[0],
            body: body ? JSON.parse(body) : null,
          })
        })
      })
      req.on('error', reject)
      if (chunked) req.write(' ')
      req.end(method === 'GET' ? undefined : raw ?? JSON.stringify(data))
    })
  }
  const me = token => send('/api/me', {
    method: 'GET', headers: token ? { authorization: `Bearer ${token}` } : {},
  })
  const login = (data, cookie) => send('/auth/login', { data, headers: cookie ? { cookie } : {} })
  const refresh = cookie => send('/auth/refresh', { headers: { cookie } })
  return { send, me, login, refresh, advance: ms => { clock += ms } }
}

test('six real requests include a denied read after logout', async t => {
  const { send, me, login, refresh } = await fixture(t)
  const data = credentials()
  const registered = await send('/auth/register', { data })
  assert.equal(registered.status, 201)
  assert.deepEqual(registered.body, { name: data.name })
  const a = await login(data)
  assert.equal(a.status, 200)
  assert.equal(a.headers['cache-control'], 'no-store')
  assert.match(a.headers['set-cookie'][0], /^__Secure-trace=[\w-]{43}; Path=\/auth; Max-Age=900; HttpOnly; Secure; SameSite=Strict$/)
  assert.deepEqual(Object.keys(a.body).sort(), ['accessToken', 'expiresIn', 'tokenType'])
  assert.equal(a.body.expiresIn, 300)
  assert.equal(a.body.tokenType, 'Bearer')
  const profile = await me(a.body.accessToken)
  assert.equal(profile.status, 200)
  assert.deepEqual(profile.body, { name: data.name })
  const b = await refresh(a.cookie)
  assert.equal(b.status, 200)
  assert.notEqual(a.cookie, b.cookie)
  assert.notEqual(a.body.accessToken, b.body.accessToken)
  const logout = await send('/auth/logout', { headers: { cookie: b.cookie } })
  assert.equal(logout.status, 204)
  assert.equal(logout.body, null)
  assert.match(logout.headers['set-cookie'][0], /Max-Age=0;/)
  const denied = await me(b.body.accessToken)
  assert.equal(denied.status, 401)
  assert.equal(denied.body.error, 'invalid_token')
  assert.match(denied.headers['www-authenticate'], /^Bearer /)
  assert.equal((await refresh(b.cookie)).status, 401)
})

test('wrong role, stale access, duplicate cookie and replay are rejected', async t => {
  const { send, me, login, refresh } = await fixture(t)
  const data = credentials()
  await send('/auth/register', { data })
  const a = await login(data)
  assert.equal((await me(a.cookie.split('=')[1])).status, 401)
  assert.equal((await refresh(a.cookie + '; ' + a.cookie)).status, 401)
  assert.equal((await refresh('__Secure-trace=' + a.body.accessToken)).status, 401)
  const b = await refresh(a.cookie)
  assert.equal((await me(a.body.accessToken)).status, 401)
  assert.equal((await me(b.body.accessToken)).status, 200)
  assert.equal((await refresh(a.cookie)).status, 401)
  assert.equal((await me(b.body.accessToken)).status, 401)
})

test('a second successful login replaces the browser session, wrong credentials do not', async t => {
  const { send, me, login } = await fixture(t)
  const data = credentials()
  await send('/auth/register', { data })
  const a = await login(data)
  const failed = await login({ ...data, password: data.password + 'x' }, a.cookie)
  const unknown = await login(credentials())
  assert.equal(failed.status, 401)
  assert.deepEqual(failed.body, unknown.body)
  assert.equal((await me(a.body.accessToken)).status, 200)
  const b = await login(data, a.cookie)
  assert.equal((await me(a.body.accessToken)).status, 401)
  assert.equal((await me(b.body.accessToken)).status, 200)
})

test('expired access can be renewed only before the fixed deadline', async t => {
  const { send, me, login, refresh, advance } = await fixture(t)
  const data = credentials()
  await send('/auth/register', { data })
  const a = await login(data)
  advance(300_000)
  assert.equal((await me(a.body.accessToken)).status, 401)
  const b = await refresh(a.cookie)
  assert.equal(b.status, 200)
  assert.match(b.headers['set-cookie'][0], /Max-Age=600;/)
  advance(600_000)
  const expired = await refresh(b.cookie)
  assert.equal(expired.status, 401)
  assert.match(expired.headers['set-cookie'][0], /Max-Age=0;/)
})

test('the service accepts only expected routes, origins and bounded JSON', async t => {
  const { send, me } = await fixture(t)
  const path = '/auth/login'
  const checks = [
    [{ headers: { host: 'another.test' } }, 403],
    [{ headers: { origin: '' } }, 403],
    [{ headers: { origin: 'http://localhost:1' } }, 403],
    [{ headers: { 'content-type': 'text/plain' } }, 415],
    [{ raw: '{' }, 400],
    [{ raw: Buffer.from([0xff]) }, 400],
    [{ raw: 'a'.repeat(2049) }, 413],
    [{ raw: 'a'.repeat(2049), chunked: true }, 413],
    [{ data: { ...credentials(), extra: 'field' } }, 422],
    [{ method: 'GET' }, 405],
  ]
  for (const [options, expected] of checks) {
    const result = await send(path, options)
    assert.equal(result.status, expected)
    assert.deepEqual(Object.keys(result.body), ['error'])
    assert.ok(!result.headers['access-control-allow-origin'])
    assert.match(result.headers['content-security-policy'], /frame-ancestors 'none'/)
  }
  assert.equal((await send('/auth/refresh', { data: credentials() })).status, 422)
  assert.equal((await send('/api/me?token=ignored', { method: 'GET' })).status, 404)
  assert.equal((await me()).status, 401)
  assert.equal((await send('/auth/logout')).status, 204)
})

test('auth throttling keeps logout available and releases the budget after one minute', async t => {
  const { send, advance } = await fixture(t)
  for (let n = 0; n < 12; n++) assert.equal((await send('/auth/login')).status, 422)
  const result = await send('/auth/register')
  assert.equal(result.status, 429)
  assert.equal(result.headers['retry-after'], '60')
  assert.equal((await send('/auth/logout')).status, 204)
  advance(60_000)
  assert.equal((await send('/auth/register')).status, 422)
})
