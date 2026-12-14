import { createHash, randomBytes } from 'node:crypto'

export const accessSeconds = 300
export const familySeconds = 900
const maxRotations = 32
const generate = () => randomBytes(32).toString('base64url')
const digest = token => createHash('sha256').update(token).digest('hex')

export class Sessions {
  #access = new Map()
  #refresh = new Map()
  #now

  constructor(now = Date.now) {
    this.#now = now
  }

  open(name) {
    this.prune()
    if (this.#access.size >= 256) return null
    const family = { name, history: new Set(), until: this.#now() + 1000 * familySeconds }
    return this.#issue(family)
  }

  #issue(family) {
    const accessToken = generate()
    const refreshToken = generate()
    const now = this.#now()
    family.access = digest(accessToken)
    family.current = digest(refreshToken)
    family.history.add(family.current)
    family.accessUntil = Math.min(family.until, now + 1000 * accessSeconds)
    this.#access.set(family.access, family)
    this.#refresh.set(family.current, family)
    return {
      accessToken, refreshToken,
      expiresIn: Math.floor((family.accessUntil - now) / 1000),
      cookieSeconds: Math.floor((family.until - now) / 1000),
    }
  }

  identify(accessToken) {
    const family = this.#access.get(digest(accessToken))
    if (!family || this.#now() >= family.accessUntil) return null
    return family.name
  }

  rotate(refreshToken) {
    const key = digest(refreshToken)
    const family = this.#refresh.get(key)
    if (!family) return null
    // An already spent token invalidates the entire family, including the latest pair.
    if (key !== family.current || family.until - this.#now() < 1000
      || family.history.size > maxRotations) {
      this.#revoke(family)
      return null
    }
    this.#access.delete(family.access)
    return this.#issue(family)
  }

  logout(refreshToken) {
    const family = this.#refresh.get(digest(refreshToken))
    if (family) this.#revoke(family)
  }

  #revoke(family) {
    this.#access.delete(family.access)
    for (const key of family.history) this.#refresh.delete(key)
  }

  prune() {
    const now = this.#now()
    for (const family of this.#access.values()) {
      if (now >= family.until) this.#revoke(family)
    }
  }
}
