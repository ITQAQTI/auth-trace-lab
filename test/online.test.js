import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { bundle } from '../scripts/build-online.mjs'

const worker = (await import('data:text/javascript;base64,' + Buffer.from(bundle()).toString('base64'))).default
const origin = 'https://lab.example'
const demo = () => ({ name: 'lab_' + randomBytes(6).toString('hex'), password: randomBytes(24).toString('hex') })

// Run the deployed SQL and Worker handler locally. The adapter implements the D1 operations used here.
function backend(t) {
  const sqlite = new DatabaseSync(':memory:')
  sqlite.exec('PRAGMA foreign_keys = ON')
  sqlite.exec(readFileSync('online/0000_demo.sql', 'utf8'))
  t.after(() => sqlite.close())
  const DB = {
    prepare(sql) {
      const stmt = sqlite.prepare(sql)
      return {
        bind(...values) {
          return {
            first: () => stmt.get(...values),
            run: () => {
              if (/RETURNING/i.test(sql)) return { results: stmt.all(...values) }
              return { meta: { changes: stmt.run(...values).changes } }
            },
          }
        },
      }
    },
    batch(queries) {
      sqlite.exec('BEGIN')
      try {
        const results = queries.map(q => q.run())
        sqlite.exec('COMMIT')
        return results
      } catch (err) {
        sqlite.exec('ROLLBACK')
        throw err
      }
    },
  }
  async function call(path, data, headers = {}) {
    const request = new Request(origin + path, {
      method: data ? 'POST' : 'GET', body: data && JSON.stringify(data),
      headers: { origin, 'content-type': 'application/json', ...headers },
    })
    const response = await worker.fetch(request, { DB })
    const set = response.headers.get('set-cookie')
    return {
      status: response.status, cookie: set?.split(';')[0], set,
      data: response.status === 204 ? null : await response.json(),
    }
  }
  const me = access => call('/api/me', undefined, { authorization: 'Bearer ' + access })
  async function start(account) {
    assert.equal((await call('/auth/register', account)).status, 201)
    const result = await call('/auth/login', account)
    assert.equal(result.status, 200)
    assert.match(result.set, /HttpOnly; Secure; SameSite=Strict/)
    assert.equal(result.data.refreshToken, undefined)
    return result
  }
  return { call, me, start, sqlite }
}

test('public build serves the online guide, API excerpts and client assets', async () => {
  const res = await worker.fetch(new Request(origin), {})
  const html = await res.text()
  assert.match(html, /data-mode="online"/)
  assert.ok(!html.includes('本机'))
  const examples = await (await worker.fetch(new Request(origin + '/source.json'), {})).json()
  assert.equal(examples.length, 6)
  assert.ok(examples.every(entries => entries.some(e => e.file === 'online/worker.js')))
  for (const [, path] of html.matchAll(/(?:href|src)="(\/[^"]+)"/g)) {
    assert.equal((await worker.fetch(new Request(origin + path), {})).status, 200)
  }
})

test('two hosted trials stay independent even when the browser shares both cookies', async t => {
  const { call, me, start, sqlite } = backend(t)
  const alice = demo()
  const bob = demo()
  const [a, b] = await Promise.all([start(alice), start(bob)])
  const cookies = { cookie: a.cookie + '; ' + b.cookie }
  assert.equal(sqlite.prepare('SELECT count(*) AS n FROM trials WHERE verifier IS NOT NULL').get().n, 0)
  assert.equal((await call('/auth/login', alice)).status, 401)
  assert.equal((await me(a.data.accessToken)).data.name, alice.name)
  const next = await call('/auth/refresh', { name: alice.name }, cookies)
  assert.equal(next.status, 200)
  assert.notEqual(next.cookie, a.cookie)
  assert.equal((await me(a.data.accessToken)).status, 401)
  assert.equal((await me(next.data.accessToken)).status, 200)
  const loggedOut = await call('/auth/logout', { name: alice.name }, { cookie: next.cookie })
  assert.equal(loggedOut.status, 204)
  assert.match(loggedOut.set, /Max-Age=0/)
  assert.equal((await me(next.data.accessToken)).status, 401)
  assert.equal((await me(b.data.accessToken)).data.name, bob.name)
  assert.equal(sqlite.prepare('SELECT count(*) AS n FROM spent').get().n, 0)
})

test('reusing a previous refresh invalidates the current pair, including simultaneous refreshes', async t => {
  const { call, me, start } = backend(t)
  const account = demo()
  const { cookie } = await start(account)
  const renew = () => call('/auth/refresh', { name: account.name }, { cookie })
  const results = await Promise.all([renew(), renew()])
  assert.deepEqual(results.map(r => r.status).sort(), [200, 401])
  const earlier = results.find(r => r.status === 200)
  assert.equal((await me(earlier.data.accessToken)).status, 401)
  assert.equal((await call('/auth/refresh', { name: account.name }, { cookie: earlier.cookie })).status, 401)
})

test('the hosted lab enforces the origin, payload bounds, identity and expiration', async t => {
  const { call, me, start, sqlite } = backend(t)
  const account = demo()
  assert.equal((await call('/auth/register', account, { origin: 'https://other.example' })).status, 403)
  assert.equal((await call('/auth/register', { ...account, password: 'real user password' })).status, 422)
  assert.equal((await call('/auth/register', { ...account, password: 'x'.repeat(3000) })).status, 413)
  const session = await start(account)
  assert.equal((await call('/auth/refresh', { name: demo().name }, { cookie: session.cookie })).status, 401)
  sqlite.exec('UPDATE trials SET until = 0')
  assert.equal((await me(session.data.accessToken)).status, 401)
  assert.equal((await call('/auth/refresh', { name: account.name }, { cookie: session.cookie })).status, 401)
})
