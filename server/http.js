import { createServer } from 'node:http'
import { API } from './api.js'

const routes = new Map([
  ['/auth/register', 'POST'], ['/auth/login', 'POST'], ['/api/me', 'GET'],
  ['/auth/refresh', 'POST'], ['/auth/logout', 'POST'],
])
const headers = {
  'Cache-Control': 'no-store',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
}

class InputError extends Error {
  constructor(status, code) {
    super(code)
    this.status = status
  }
}

async function readJSON(req) {
  if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers['content-type'] ?? '')) {
    throw new InputError(415, 'expected_json')
  }
  const limit = 2048
  if (Number(req.headers['content-length']) > limit) throw new InputError(413, 'body_too_large')
  let length = 0
  const chunks = []
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    length += chunk.length
    if (length > limit) throw new InputError(413, 'body_too_large')
    chunks.push(chunk)
  }
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)))
  } catch {
    throw new InputError(400, 'bad_json')
  }
}

// One process, one loopback interface. Ignore all forwarded client headers.
function localBudget(now) {
  let end = 0
  let total = 0
  let expensive = 0
  return path => {
    const time = now()
    if (time >= end) {
      end = time + 60_000
      total = expensive = 0
    }
    total++
    const needsHash = path === '/auth/register' || path === '/auth/login'
    if (needsHash) expensive++
    if (total > 120 || (needsHash && expensive > 12)) {
      return Math.ceil((end - time) / 1000)
    }
    return 0
  }
}

export function createLab({ assets = new Map(), now = Date.now } = {}) {
  const api = new API(now)
  const throttle = localBudget(now)
  const server = createServer({ requestTimeout: 10_000, headersTimeout: 10_000 }, async (req, res) => {
    const { url, method } = req
    function send(status, body, extra = {}) {
      res.writeHead(status, { ...headers, 'Content-Type': 'application/json; charset=utf-8', ...extra })
      res.end(body === undefined ? undefined : JSON.stringify(body))
    }
    function fail(status, code, extra) {
      req.resume()
      send(status, { error: code }, extra)
    }

    try {
      const port = req.socket.localPort
      const host = port === 80 ? 'localhost' : `localhost:${port}`
      if (req.headers.host !== host) return fail(403, 'unexpected_host')
      const asset = assets.get(url)
      if (method === 'GET' && asset) {
        res.writeHead(200, { ...headers, 'Content-Type': asset.type })
        return res.end(asset.content)
      }
      const expected = routes.get(url)
      if (!expected) return fail(404, 'not_found')
      if (method !== expected) return fail(405, 'wrong_method', { Allow: expected })
      const origin = req.headers.origin
      if ((method === 'POST' || origin !== undefined) && origin !== `http://${host}`) {
        return fail(403, 'wrong_origin')
      }
      const delay = throttle(url)
      if (delay) return fail(429, 'rate_limited', { 'Retry-After': String(delay) })
      const input = method === 'POST' ? await readJSON(req) : undefined
      const result = await api.handle(url, req.headers, input)
      send(result.status, result.body, result.headers)
    } catch (err) {
      if (res.headersSent || req.destroyed && !req.complete) return res.destroy()
      if (err instanceof InputError) return fail(err.status, err.message)
      fail(500, 'internal_error')
    }
  })
  const cleanup = setInterval(() => api.prune(), 60_000)
  cleanup.unref()
  server.once('close', () => clearInterval(cleanup))
  return server
}
