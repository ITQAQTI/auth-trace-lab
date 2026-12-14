import { test } from 'node:test'
import { randomBytes } from 'node:crypto'
import assert from 'node:assert/strict'
import { Accounts, validCredentials } from '../server/accounts.js'

const name = 'lab_0123456789ab'
const password = randomBytes(24).toString('hex')
const credentials = { name, password }

test('only a generated alias and a bounded password cross the HTTP boundary', () => {
  assert.ok(validCredentials(credentials))
  for (const value of [
    null, [], {}, { ...credentials, id: 1 }, { ...credentials, name: 'other' },
    { name, password: '' }, { name, password: 'a'.repeat(129) },
    { name, password: '界'.repeat(43) }, { name, password: 'x'.repeat(16) + '\uD800' },
  ]) assert.equal(validCredentials(value), false)
})

test('simultaneous registrations cannot replace a verifier, work is bounded', async () => {
  const accounts = new Accounts()
  const results = await Promise.all([1, 2, 3].map(() => accounts.register(credentials)))
  assert.deepEqual(results.sort(), ['busy', 'created', 'taken'])
  assert.equal(await accounts.authenticate(credentials), 'ok')
})

test('wrong password, unknown user and expired record all fail alike', async () => {
  let now = 1000
  const accounts = new Accounts(() => now)
  assert.equal(await accounts.register(credentials), 'created')
  assert.equal(await accounts.authenticate({ name, password: password + 'x' }), 'invalid')
  assert.equal(await accounts.authenticate({ name: 'lab_abcdefabcdef', password }), 'invalid')
  now += 30 * 60_000
  assert.equal(await accounts.authenticate(credentials), 'invalid')
  accounts.prune()
  assert.equal(await accounts.register(credentials), 'created')
})
