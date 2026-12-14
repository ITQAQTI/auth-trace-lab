import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { Trace, steps } from '../public/flow.js'
import { messages, guide } from '../public/guide.js'
import { sourceGuide } from '../server/assets.js'

test('all six lessons quote line ranges in the actual source tree', () => {
  const samples = sourceGuide()
  assert.equal(samples.length, steps.length)
  assert.equal(guide.length, steps.length)
  for (const examples of samples) {
    assert.ok(examples.length >= 3)
    for (const { file, code, first, last } of examples) {
      const lines = readFileSync(file, 'utf8').split(/\r?\n/).slice(first - 1, last)
      assert.deepEqual(lines.map(line => line.trim()), code.split('\n').map(line => line.trim()))
      assert.ok(code.length > 40)
    }
  }
})

test('the renderer receives no raw password or token, even after logout', async t => {
  const trace = new Trace()
  const tokens = [0, 1].map(() => randomBytes(32).toString('base64url'))
  let password
  let i = 0
  t.mock.method(globalThis, 'fetch', async (path, options) => {
    assert.equal(path, steps[i].path)
    const data = options.body && JSON.parse(options.body)
    if (i === 0) password = data.password
    if (i === 1) assert.equal(data.password, password)
    if (i === 2 || i === 5) {
      assert.equal(options.credentials, 'omit')
      assert.equal(options.headers.Authorization, 'Bearer ' + tokens[i === 2 ? 0 : 1])
    }
    if (i === 3 || i === 4) assert.deepEqual(data, {})
    const bodies = [
      { name: trace.alias }, { accessToken: tokens[0], tokenType: 'Bearer', expiresIn: 300 },
      { name: trace.alias }, { accessToken: tokens[1], tokenType: 'Bearer', expiresIn: 299 },
      null, { error: 'invalid_token' },
    ]
    const status = steps[i].status
    const body = bodies[i++]
    return body ? Response.json(body, { status }) : new Response(null, { status })
  })
  for (const [index, step] of steps.entries()) {
    const info = await trace.advance()
    assert.equal(info.status, step.status)
    assert.equal(trace.next, index + 1)
    const view = JSON.stringify([trace, info, messages(index, step, info, trace.alias)])
    for (const secret of [password, ...tokens]) assert.ok(!view.includes(secret))
  }
  const previous = trace.alias
  await trace.reset()
  assert.notEqual(trace.alias, previous)
  assert.equal(trace.next, 0)
  assert.equal(i, 6)
})

test('unexpected server errors stop the flow and cannot inject response text into the view', async t => {
  const trace = new Trace()
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ error: 'untrusted value' }, { status: 429, headers: { 'Retry-After': '12' } }))
  const info = await trace.advance()
  assert.equal(trace.next, 0)
  assert.equal(info.status, 429)
  assert.match(info.error, /12/)
  assert.ok(!JSON.stringify(info).includes('untrusted'))
})
