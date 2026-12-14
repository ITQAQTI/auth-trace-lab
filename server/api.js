import { Accounts, validCredentials } from './accounts.js'
import { Sessions } from './sessions.js'

const error = (status, code, headers) => ({ status, body: { error: code }, headers })
const busy = () => error(503, 'lab_busy', { 'Retry-After': '5' })
const invalid = () => error(401, 'invalid_credentials')

function readRefresh(header = '') {
  const values = header.split(';').map(item => item.trim())
    .filter(item => item.startsWith('__Secure-trace='))
  if (values.length !== 1) return ''
  return /^__Secure-trace=([\w-]{43})$/.exec(values[0])?.[1] ?? ''
}

export function cookie(value = '', seconds = 0) {
  return { 'Set-Cookie': `__Secure-trace=${value}; Path=/auth; Max-Age=${seconds}; HttpOnly; Secure; SameSite=Strict` }
}

export function sendPair(pair) {
  const { accessToken, expiresIn, refreshToken, cookieSeconds } = pair
  return {
    status: 200,
    body: { accessToken, tokenType: 'Bearer', expiresIn },
    headers: cookie(refreshToken, cookieSeconds),
  }
}

export function profile(sessions, authorization = '') {
  const token = /^Bearer ([\w-]{43})$/i.exec(authorization)?.[1]
  const name = token && sessions.identify(token)
  if (!name) return error(401, 'invalid_token', { 'WWW-Authenticate': 'Bearer realm="lab"' })
  return { status: 200, body: { name } }
}

export class API {
  constructor(now) {
    this.accounts = new Accounts(now)
    this.sessions = new Sessions(now)
  }

  prune() {
    this.accounts.prune()
    this.sessions.prune()
  }

  async register(body) {
    if (!validCredentials(body)) return error(422, 'invalid_input')
    const result = await this.accounts.register(body)
    if (result === 'busy') return busy()
    if (result === 'taken') return error(409, 'alias_taken')
    return { status: 201, body: { name: body.name } }
  }

  async login(body, previous) {
    if (!validCredentials(body)) return error(422, 'invalid_input')
    const result = await this.accounts.authenticate(body)
    if (result === 'busy') return busy()
    if (result !== 'ok') return invalid()
    this.sessions.logout(previous)
    const pair = this.sessions.open(body.name)
    return pair ? sendPair(pair) : busy()
  }

  refresh(token) {
    const pair = this.sessions.rotate(token)
    return pair ? sendPair(pair) : error(401, 'invalid_refresh', cookie())
  }

  logout(token) {
    this.sessions.logout(token)
    return { status: 204, headers: cookie() }
  }

  handle(path, headers, body) {
    if (path === '/api/me') return profile(this.sessions, headers.authorization)
    if (path === '/auth/register') return this.register(body)
    const token = readRefresh(headers.cookie)
    if (path === '/auth/login') return this.login(body, token)
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length) {
      return error(422, 'expected_empty_object')
    }
    if (path === '/auth/refresh') return this.refresh(token)
    if (path === '/auth/logout') return this.logout(token)
    return error(404, 'not_found')
  }
}
