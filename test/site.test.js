import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { loadAssets, sourceGuide } from '../server/assets.js'
import { createLab } from '../server/http.js'

test('the UI serves all required local assets under a restrictive policy', async t => {
  const server = createLab({ assets: loadAssets() })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const origin = `http://localhost:${server.address().port}`
  const res = await fetch(origin)
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('cache-control'), 'no-store')
  assert.equal(res.headers.get('referrer-policy'), 'no-referrer')
  assert.match(res.headers.get('content-security-policy'), /connect-src 'self'/)
  const html = await res.text()
  const paths = Array.from(html.matchAll(/(?:src|href)="(\/[^"]+)"/g), match => match[1])
  for (const path of [...paths, '/flow.js', '/guide.js']) {
    const response = await fetch(origin + path)
    assert.equal(response.status, 200, path)
    assert.ok((await response.text()).length > 0)
  }
  const source = await (await fetch(origin + '/source.json')).json()
  assert.deepEqual(source, sourceGuide())
  for (const path of ['/server/main.js', '/.env', '/source.json?file=other', '/.git/config']) {
    assert.equal((await fetch(origin + path)).status, 404)
  }
})
