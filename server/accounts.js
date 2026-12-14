import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'

const derive = promisify(scrypt)
const options = { N: 2 ** 15, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }
const lifetime = 30 * 60_000
const dummy = { salt: randomBytes(16), verifier: randomBytes(32) }

export function validCredentials(body) {
  return body !== null && typeof body === 'object' && !Array.isArray(body)
    && Object.keys(body).length === 2
    && typeof body.name === 'string' && /^lab_[a-f0-9]{12}$/.test(body.name)
    && typeof body.password === 'string' && body.password.isWellFormed()
    && body.password.length >= 15 && Buffer.byteLength(body.password) <= 128
}

export class Accounts {
  #users = new Map()
  #now
  #working = 0

  constructor(now = Date.now) {
    this.#now = now
  }

  // Keep the memory used by concurrent scrypt calls bounded on small machines.
  async #hash(password, salt) {
    if (this.#working >= 2) return null
    this.#working++
    try {
      return await derive(password, salt, 32, options)
    } finally {
      this.#working--
    }
  }

  async register({ name, password }) {
    const salt = randomBytes(16)
    const verifier = await this.#hash(password, salt)
    if (!verifier) return 'busy'
    this.prune()
    // Check after awaiting scrypt so two registrations cannot replace each other.
    if (this.#users.has(name)) return 'taken'
    if (this.#users.size >= 256) return 'busy'
    this.#users.set(name, { salt, verifier, expires: this.#now() + lifetime })
    return 'created'
  }

  async authenticate({ name, password }) {
    const record = this.#users.get(name) ?? dummy
    const candidate = await this.#hash(password, record.salt)
    if (!candidate) return 'busy'
    const match = timingSafeEqual(record.verifier, candidate)
    candidate.fill(0)
    if (!match || record === dummy || record.expires <= this.#now()) return 'invalid'
    record.expires = this.#now() + lifetime
    return 'ok'
  }

  prune() {
    const now = this.#now()
    for (const [name, record] of this.#users) {
      if (record.expires <= now) this.#users.delete(name)
    }
  }
}
