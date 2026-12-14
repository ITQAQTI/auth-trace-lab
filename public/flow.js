export const online = globalThis.document?.documentElement?.dataset?.mode === 'online'

export const steps = [
  { name: '注册账号', method: 'POST', path: '/auth/register', status: 201 },
  { name: '登录认证', method: 'POST', path: '/auth/login', status: 200 },
  { name: '读取资料', method: 'GET', path: '/api/me', status: 200 },
  { name: '刷新令牌', method: 'POST', path: '/auth/refresh', status: 200 },
  { name: '退出登录', method: 'POST', path: '/auth/logout', status: 204 },
  { name: '验证撤销', method: 'GET', path: '/api/me', status: 401 },
]

function randomHex(bytes) {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)),
    byte => byte.toString(16).padStart(2, '0')).join('')
}

function makeAccount() {
  return { name: 'lab_' + randomHex(6), password: randomHex(24) }
}

function post(path, data = {}) {
  return fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: path === '/auth/register' ? 'omit' : 'same-origin',
    body: JSON.stringify(data),
    redirect: 'error',
  })
}

function readProfile(token) {
  return fetch('/api/me', {
    headers: { Authorization: `Bearer ${token}` },
    credentials: 'omit',
    redirect: 'error',
  })
}

function failure(status, retry) {
  if (status === 429) return `操作太频繁，请在 ${Number(retry) || 60} 秒后重试。`
  if (status === 503) return '服务正忙，请稍后重试。'
  if (status === 401) return '凭据已失效，请重置流程，并确认浏览器允许本站 Cookie。'
  if (status === 403) return '来源检查未通过，请从原始网址重新打开。'
  return '服务返回了意外结果，请重置流程后重试。'
}

// Only return allowlisted metadata. Never give the renderer raw request or response objects.
export class Trace {
  #account = makeAccount()
  #access
  #expires = 0
  #hasSession = false
  #next = 0

  get next() {
    return this.#next
  }

  get alias() {
    return this.#account.name
  }

  // The hosted demo selects the matching HttpOnly cookie by this public alias.
  #sessionBody() {
    return online ? { name: this.alias } : {}
  }

  async reset() {
    if (this.#hasSession) {
      const res = await post('/auth/logout', this.#sessionBody())
      if (res.status !== 204) throw new Error('logout')
    }
    this.#account = makeAccount()
    this.#access = undefined
    this.#hasSession = false
    this.#next = this.#expires = 0
  }

  async advance() {
    const index = this.#next
    const step = steps[index]
    if (!step) throw new Error('complete')
    const start = performance.now()
    const res = step.method === 'GET'
      ? await readProfile(this.#access)
      : await post(step.path, index < 2 ? this.#account : this.#sessionBody())
    const body = res.status === 204 ? null : await res.json()
    const info = { status: res.status, ms: Math.round(performance.now() - start) }
    if (res.status !== step.status) {
      info.error = failure(res.status, res.headers.get('Retry-After'))
      return info
    }
    if (index === 0 || index === 2) {
      if (body?.name !== this.alias) throw new Error('alias')
    } else if (index === 1 || index === 3) {
      this.#hasSession = true
      if (!/^[\w-]{43}$/.test(body?.accessToken) || body.tokenType !== 'Bearer'
         || !Number.isInteger(body.expiresIn) || body.expiresIn < 1
         || body.accessToken === this.#access) throw new Error('invalid_pair')
      this.#access = body.accessToken
      this.#expires = start + body.expiresIn * 1000
      this.#account = { name: this.alias }
      info.expiresIn = body.expiresIn
    } else if (index === 4) {
      // Keep this one token until the deliberate denied read. Then discard it.
      this.#hasSession = false
    } else {
      if (body?.error !== 'invalid_token') throw new Error('denial')
      info.mayHaveExpired = performance.now() >= this.#expires
      this.#access = undefined
    }
    this.#next++
    return info
  }
}
