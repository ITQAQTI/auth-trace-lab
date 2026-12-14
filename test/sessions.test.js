import { test } from 'node:test'
import assert from 'node:assert/strict'
import { accessSeconds, familySeconds, Sessions } from '../server/sessions.js'

test('opaque access and refresh credentials have distinct roles', () => {
  const store = new Sessions()
  const pair = store.open('guest')
  assert.match(pair.accessToken, /^[a-zA-Z0-9_-]{43}$/)
  assert.match(pair.refreshToken, /^[a-zA-Z0-9_-]{43}$/)
  assert.notEqual(pair.accessToken, pair.refreshToken)
  assert.equal(store.identify(pair.refreshToken), null)
  assert.equal(store.rotate(pair.accessToken), null)
  assert.equal(store.identify(pair.accessToken), 'guest')
})

test('rotation spends the old pair, reuse closes only the affected family', () => {
  const store = new Sessions()
  const first = store.open('guest')
  const other = store.open('guest')
  const second = store.rotate(first.refreshToken)
  const latest = store.rotate(second.refreshToken)
  assert.equal(store.identify(first.accessToken), null)
  assert.equal(store.identify(latest.accessToken), 'guest')
  assert.equal(store.rotate(first.refreshToken), null)
  assert.equal(store.identify(latest.accessToken), null)
  assert.equal(store.rotate(latest.refreshToken), null)
  assert.equal(store.identify(other.accessToken), 'guest')
})

test('access expires independently and refresh cannot extend the absolute deadline', () => {
  let now = 0
  const store = new Sessions(() => now)
  const pair = store.open('guest')
  now = 1000 * accessSeconds
  assert.equal(store.identify(pair.accessToken), null)
  now = 1000 * familySeconds - 5000
  const renewed = store.rotate(pair.refreshToken)
  assert.equal(renewed.cookieSeconds, 5)
  assert.equal(renewed.expiresIn, 5)
  assert.equal(store.identify(renewed.accessToken), 'guest')
  now += 5000
  assert.equal(store.identify(renewed.accessToken), null)
  assert.equal(store.rotate(renewed.refreshToken), null)
})

test('logout is idempotent and revokes both credentials immediately', () => {
  const store = new Sessions()
  const original = store.open('guest')
  const active = store.rotate(original.refreshToken)
  store.logout(active.refreshToken)
  store.logout(active.refreshToken)
  assert.equal(store.identify(active.accessToken), null)
  assert.equal(store.rotate(active.refreshToken), null)
})

test('capacity and rotation history are bounded and released', () => {
  let now = 0
  const store = new Sessions(() => now)
  let current = store.open('guest')
  for (let step = 0; step < 32; step++) current = store.rotate(current.refreshToken)
  assert.equal(store.rotate(current.refreshToken), null)
  assert.equal(store.identify(current.accessToken), null)
  for (let i = 0; i < 256; i++) assert.ok(store.open('another'))
  assert.equal(store.open('full'), null)
  now += 1000 * familySeconds
  assert.ok(store.open('space'))
})
