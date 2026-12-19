export class LoginRateLimiter {
  constructor({ maxAttempts = 10, windowMs = 15 * 60 * 1000 } = {}) {
    this.maxAttempts = maxAttempts
    this.windowMs = windowMs
    this.buckets = new Map()
    this.sweepTimer = setInterval(() => this.sweep(), Math.min(windowMs, 5 * 60 * 1000))
    this.sweepTimer.unref()
  }

  _keys(ip, username) {
    const cleanIp = ip || 'unknown'
    const cleanUser = typeof username === 'string' ? username.trim().toLowerCase() : ''
    return cleanUser ? [`ip:${cleanIp}`, `pair:${cleanIp}:${cleanUser}`] : [`ip:${cleanIp}`]
  }

  _prune(timestamps, now) {
    const cutoff = now - this.windowMs
    let idx = 0
    while (idx < timestamps.length && timestamps[idx] <= cutoff) idx++
    if (idx > 0) timestamps.splice(0, idx)
  }

  check(ip, username) {
    const now = Date.now()
    let maxRetryMs = 0
    for (const key of this._keys(ip, username)) {
      const limit = key.startsWith('ip:') ? this.maxAttempts * 3 : this.maxAttempts
      const entries = this.buckets.get(key)
      if (!entries) continue
      this._prune(entries, now)
      if (entries.length === 0) {
        this.buckets.delete(key)
        continue
      }
      if (entries.length >= limit) {
        const retryMs = Math.max(1000, entries[0] + this.windowMs - now)
        if (retryMs > maxRetryMs) maxRetryMs = retryMs
      }
    }
    if (maxRetryMs > 0) {
      return { allowed: false, retryAfterSeconds: Math.ceil(maxRetryMs / 1000) }
    }
    return { allowed: true, retryAfterSeconds: 0 }
  }

  recordFailure(ip, username) {
    const now = Date.now()
    for (const key of this._keys(ip, username)) {
      let entries = this.buckets.get(key)
      if (!entries) {
        entries = []
        this.buckets.set(key, entries)
      }
      this._prune(entries, now)
      entries.push(now)
    }
  }

  recordSuccess(ip, username) {
    const cleanIp = ip || 'unknown'
    const cleanUser = typeof username === 'string' ? username.trim().toLowerCase() : ''
    if (cleanUser) {
      this.buckets.delete(`pair:${cleanIp}:${cleanUser}`)
    }
  }

  sweep() {
    const now = Date.now()
    for (const [key, entries] of this.buckets) {
      this._prune(entries, now)
      if (entries.length === 0) this.buckets.delete(key)
    }
  }

  close() {
    clearInterval(this.sweepTimer)
    this.buckets.clear()
  }
}
