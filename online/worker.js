// Public lab only. A trial has no link to the visitor's identity or platform account.
// scripts/build-online.mjs appends the allowlisted client assets and source excerpts.
const encoder = new TextEncoder()
const minute = 60_000
const tokenLife = 5 * minute
const sessionLife = 15 * minute
const privateHeaders = {
  'Cache-Control': 'no-store',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
}
const response = (status, body, headers = {}) => new Response(
  body === null ? null : JSON.stringify(body),
  { status, headers: { ...privateHeaders, 'Content-Type': 'application/json; charset=utf-8', ...headers } },
)
const error = (status, code, headers) => response(status, { error: code }, headers)

function encode(bytes) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

function random(size) {
  return encode(crypto.getRandomValues(new Uint8Array(size)))
}

async function digest(value) {
  return encode(await crypto.subtle.digest('SHA-256', encoder.encode(value)))
}

async function derive(password, salt) {
  // Only browser-generated 192-bit trial secrets are accepted. No human passwords.
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits({
    name: 'PBKDF2', hash: 'SHA-256', salt: encoder.encode(salt), iterations: 100_000,
  }, key, 256)
  return encode(bits)
}

function valid(body, credential) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return false
  if (typeof body.name !== 'string' || !/^lab_[a-f0-9]{12}$/.test(body.name)) return false
  if (!credential) return Object.keys(body).length === 1
  return Object.keys(body).length === 2 && typeof body.password === 'string'
    && /^[a-f0-9]{48}$/.test(body.password)
}

async function register(db, { name, password }) {
  const salt = random(16)
  const verifier = await derive(password, salt)
  const now = Date.now()
  const [, inserted] = await db.batch([
    db.prepare('DELETE FROM trials WHERE name IN (SELECT name FROM trials WHERE until <= ? LIMIT 64)').bind(now),
    db.prepare(`INSERT OR IGNORE INTO trials(name, salt, verifier, until)
      SELECT ?, ?, ?, ? WHERE (SELECT count(*) FROM trials) < 4096`)
      .bind(name, salt, verifier, now + 30 * minute),
  ])
  if (!inserted.meta.changes) return error(503, 'lab_busy', { 'Retry-After': '30' })
  return response(201, { name })
}

function cookie(name, value = '', seconds = 0) {
  return { 'Set-Cookie': `__Secure-trace-${name}=${value}; Path=/auth; Max-Age=${seconds}; HttpOnly; Secure; SameSite=Strict` }
}

function readRefresh(request, name) {
  const prefix = `__Secure-trace-${name}=`
  const values = (request.headers.get('Cookie') ?? '').split(';').map(v => v.trim())
    .filter(v => v.startsWith(prefix))
  if (values.length !== 1) return null
  const token = values[0].slice(prefix.length)
  return /^[\w-]{43}$/.test(token) ? token : null
}

async function newPair() {
  const access = random(32)
  const refresh = random(32)
  return { access, refresh, accessHash: await digest(access), refreshHash: await digest(refresh) }
}

function issue(name, pair, until, now) {
  const remaining = Math.floor((until - now) / 1000)
  const expiresIn = Math.min(tokenLife / 1000, remaining)
  return response(200, { accessToken: pair.access, tokenType: 'Bearer', expiresIn },
    cookie(name, pair.refresh, remaining))
}

async function login(db, { name, password }) {
  const row = await db.prepare('SELECT salt FROM trials WHERE name = ?').bind(name).first()
  const candidate = await derive(password, row?.salt ?? random(16))
  const pair = await newPair()
  const now = Date.now()
  const until = now + sessionLife
  // One conditional write consumes the verifier. Two simultaneous logins cannot both win.
  const result = await db.prepare(`UPDATE trials SET salt = NULL, verifier = NULL,
    access = ?, refresh = ?, access_until = ?, until = ?
    WHERE name = ? AND verifier = ? AND until > ?`)
    .bind(pair.accessHash, pair.refreshHash, now + tokenLife, until, name, candidate, now).run()
  if (!result.meta.changes) return error(401, 'invalid_credentials')
  return issue(name, pair, until, now)
}

async function profile(db, request) {
  const auth = request.headers.get('Authorization') ?? ''
  const access = /^Bearer ([\w-]{43})$/i.exec(auth)?.[1]
  const row = access && await db.prepare(`SELECT name FROM trials
    WHERE access = ? AND access_until > ? AND until > ?`)
    .bind(await digest(access), Date.now(), Date.now()).first()
  if (!row) return error(401, 'invalid_token', { 'WWW-Authenticate': 'Bearer realm="lab"' })
  return response(200, { name: row.name })
}

async function rotate(db, request, name) {
  const token = readRefresh(request, name)
  const denied = () => error(401, 'invalid_refresh', cookie(name))
  if (!token) return denied()
  const hash = await digest(token)
  const pair = await newPair()
  const now = Date.now()
  // A single D1 transaction detects reuse and consumes the current refresh exactly once.
  const [, , updated] = await db.batch([
    db.prepare(`DELETE FROM trials WHERE name = ? AND (
      (refresh = ? AND (until < ? OR rotations >= 32))
      OR EXISTS (SELECT 1 FROM spent WHERE name = ? AND digest = ?))`)
      .bind(name, hash, now + 1000, name, hash),
    db.prepare(`INSERT INTO spent(digest, name)
      SELECT refresh, name FROM trials WHERE name = ? AND refresh = ?`).bind(name, hash),
    db.prepare(`UPDATE trials SET access = ?, refresh = ?, rotations = rotations + 1,
      access_until = min(until, ?) WHERE name = ? AND refresh = ? RETURNING until`)
      .bind(pair.accessHash, pair.refreshHash, now + tokenLife, name, hash),
  ])
  const row = updated.results[0]
  return row ? issue(name, pair, row.until, now) : denied()
}

async function logout(db, request, name) {
  const token = readRefresh(request, name)
  if (token) {
    const hash = await digest(token)
    await db.prepare(`DELETE FROM trials WHERE name = ?
      AND (refresh = ? OR EXISTS (SELECT 1 FROM spent WHERE name = ? AND digest = ?))`)
      .bind(name, hash, name, hash).run()
  }
  return response(204, null, cookie(name))
}

// Best-effort cost control per isolate. No IP addresses are written to D1 or logs.
const budget = new Map()
function allowed(request) {
  const key = request.headers.get('CF-Connecting-IP') || 'shared'
  const now = Date.now()
  let slot = budget.get(key)
  if (!slot || slot.end <= now) {
    if (budget.size >= 2048) budget.delete(budget.keys().next().value)
    slot = { count: 0, end: now + minute }
    budget.set(key, slot)
  }
  return ++slot.count <= (key === 'shared' ? 600 : 30)
}

async function parse(request) {
  if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers.get('Content-Type') || '')) {
    return error(415, 'expected_json')
  }
  const reader = request.body?.getReader()
  if (!reader) return error(400, 'bad_json')
  const bytes = new Uint8Array(2048)
  let size = 0
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    if (size + value.length > bytes.length) {
      await reader.cancel()
      return error(413, 'body_too_large')
    }
    bytes.set(value, size)
    size += value.length
  }
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, size)))
  } catch {
    return error(400, 'bad_json')
  }
}

async function route(request, env) {
  const url = new URL(request.url)
  const path = url.pathname
  const asset = files.get(path)
  if (asset && ['GET', 'HEAD'].includes(request.method)) {
    return new Response(request.method === 'HEAD' ? null : asset.content, {
      headers: { ...privateHeaders, 'Content-Type': asset.type },
    })
  }
  if (url.search || !['/auth/register', '/auth/login', '/api/me', '/auth/refresh', '/auth/logout'].includes(path)) {
    return error(404, 'not_found')
  }
  const read = path === '/api/me'
  const method = read ? 'GET' : 'POST'
  if (request.method !== method) return error(405, 'wrong_method', { Allow: method })
  const origin = request.headers.get('Origin')
  if ((!read || origin) && origin !== url.origin) return error(403, 'wrong_origin')
  const db = env.DB
  if (!db) return error(503, 'lab_busy')
  if (read) return profile(db, request)
  const credential = path === '/auth/register' || path === '/auth/login'
  if (credential && !allowed(request)) return error(429, 'rate_limited', { 'Retry-After': '60' })
  const body = await parse(request)
  if (body instanceof Response) return body
  if (!valid(body, credential)) return error(422, 'invalid_input')
  if (path === '/auth/register') return register(db, body)
  if (path === '/auth/login') return login(db, body)
  if (path === '/auth/refresh') return rotate(db, request, body.name)
  return logout(db, request, body.name)
}

export default {
  async fetch(request, env) {
    try {
      return await route(request, env)
    } catch {
      return error(500, 'internal_error')
    }
  },
}
