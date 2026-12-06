// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

/**
 * Fixed-window in-memory rate limiter. Keys are arbitrary strings
 * (e.g. `${ip}|${email}`). Process-local: resets when the API restarts.
 */
export class RateLimiter {
  private readonly hits = new Map<string, { count: number; resetAt: number }>()

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  /** Record an attempt. Returns false (and the seconds to wait) once the limit is exceeded. */
  hit(key: string): { allowed: boolean; retryAfterSeconds: number } {
    const now = this.now()
    this.sweep(now)
    let entry = this.hits.get(key)
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + this.windowMs }
      this.hits.set(key, entry)
    }
    entry.count += 1
    const retryAfterSeconds = Math.max(1, Math.ceil((entry.resetAt - now) / 1000))
    return { allowed: entry.count <= this.limit, retryAfterSeconds }
  }

  /** Current state of a key without recording an attempt. */
  peek(key: string): { count: number; retryAfterSeconds: number } {
    const now = this.now()
    const entry = this.hits.get(key)
    if (!entry || entry.resetAt <= now) return { count: 0, retryAfterSeconds: 0 }
    return { count: entry.count, retryAfterSeconds: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)) }
  }

  /** Forget a key (e.g. after a successful login). */
  reset(key: string): void {
    this.hits.delete(key)
  }

  private sweep(now: number): void {
    if (this.hits.size < 10_000) return
    for (const [key, entry] of this.hits) {
      if (entry.resetAt <= now) this.hits.delete(key)
    }
  }
}

/**
 * Per-account exponential backoff. The first `freeFailures` failed attempts
 * cost nothing; each further failure locks the account for base * 2^n ms
 * (capped at maxMs). A success resets it; an account with no failures for
 * forgetMs starts over. Keyed on the account only, so it works across IPs,
 * and the lockout an attacker can force stays short and bounded.
 */
export class AccountBackoff {
  private readonly state = new Map<string, { failures: number; lockedUntil: number; lastFailure: number }>()

  constructor(
    private readonly freeFailures = 5,
    private readonly baseMs = 1000,
    private readonly maxMs = 15 * 60 * 1000,
    private readonly forgetMs = 60 * 60 * 1000,
    private readonly now: () => number = Date.now,
  ) {}

  /** Seconds the account must wait before the next attempt (0 = allowed). */
  waitSeconds(account: string): number {
    const now = this.now()
    const entry = this.state.get(account)
    if (!entry) return 0
    if (now - entry.lastFailure >= this.forgetMs) {
      this.state.delete(account)
      return 0
    }
    return entry.lockedUntil > now ? Math.max(1, Math.ceil((entry.lockedUntil - now) / 1000)) : 0
  }

  fail(account: string): void {
    const now = this.now()
    this.sweep(now)
    let entry = this.state.get(account)
    if (!entry || now - entry.lastFailure >= this.forgetMs) {
      entry = { failures: 0, lockedUntil: 0, lastFailure: now }
      this.state.set(account, entry)
    }
    entry.failures += 1
    entry.lastFailure = now
    const over = entry.failures - this.freeFailures
    if (over > 0) {
      const delay = Math.min(this.baseMs * 2 ** Math.min(over - 1, 30), this.maxMs)
      entry.lockedUntil = now + delay
    }
  }

  succeed(account: string): void {
    this.state.delete(account)
  }

  /** Failures counted against the account right now (0 once forgotten). */
  failureCount(account: string): number {
    const entry = this.state.get(account)
    if (!entry || this.now() - entry.lastFailure >= this.forgetMs) return 0
    return entry.failures
  }

  /** Failed attempts allowed before the backoff starts. */
  get freeFailureCount(): number {
    return this.freeFailures
  }

  private sweep(now: number): void {
    if (this.state.size < 10_000) return
    for (const [key, entry] of this.state) {
      if (now - entry.lastFailure >= this.forgetMs) this.state.delete(key)
    }
  }
}

/** One reserved login attempt. Settle it exactly once; later calls are no-ops. */
export interface LoginAttempt {
  /** The credentials were wrong: count a failure for the IP and the account. */
  fail(): void
  /** The login succeeded: reset the account's backoff. */
  succeed(): void
  /** Drop the reservation without an outcome (e.g. the request threw). */
  release(): void
}

/**
 * Login throttling: a cap on failed attempts per client IP (stops spraying
 * many accounts from one address) plus per-account exponential backoff
 * (stops guessing one account from many addresses, without letting one IP
 * lock an account out for long).
 *
 * check() reserves the attempt synchronously, before the (slow, awaited)
 * password verification. Reserved attempts that have not been settled yet
 * count as pending failures towards both limits, so a parallel burst cannot
 * slip past a check that only saw the failures already recorded.
 */
export class LoginGuard {
  private readonly ipFailures: RateLimiter
  private readonly accounts: AccountBackoff
  private readonly ipFailureLimit: number
  private readonly inFlightByIp = new Map<string, number>()
  private readonly inFlightByAccount = new Map<string, number>()

  constructor(
    ipFailureLimit = 30,
    ipWindowMs = 15 * 60 * 1000,
    now: () => number = Date.now,
    accountBackoff?: AccountBackoff,
  ) {
    this.ipFailureLimit = ipFailureLimit
    this.ipFailures = new RateLimiter(ipFailureLimit, ipWindowMs, now)
    this.accounts = accountBackoff ?? new AccountBackoff(5, 1000, 15 * 60 * 1000, 60 * 60 * 1000, now)
  }

  /**
   * Whether an attempt may proceed; otherwise how long to wait (429). An
   * allowed attempt is reserved and must be settled via the returned handle.
   */
  check(ip: string, account: string): { allowed: boolean; retryAfterSeconds: number; attempt?: LoginAttempt } {
    const ipState = this.ipFailures.peek(ip)
    const ipInFlight = this.inFlightByIp.get(ip) ?? 0
    if (ipState.count + ipInFlight >= this.ipFailureLimit) {
      return { allowed: false, retryAfterSeconds: Math.max(1, ipState.retryAfterSeconds) }
    }
    const wait = this.accounts.waitSeconds(account)
    if (wait > 0) return { allowed: false, retryAfterSeconds: wait }
    // Pending attempts on one account may not outrun the free failures left;
    // once those are used up, only one attempt at a time.
    const accountInFlight = this.inFlightByAccount.get(account) ?? 0
    const freeLeft = this.accounts.freeFailureCount - this.accounts.failureCount(account)
    if (accountInFlight >= Math.max(1, freeLeft + 1)) return { allowed: false, retryAfterSeconds: 1 }

    bump(this.inFlightByIp, ip, 1)
    bump(this.inFlightByAccount, account, 1)
    let settled = false
    const settle = (outcome: () => void) => {
      if (settled) return
      settled = true
      bump(this.inFlightByIp, ip, -1)
      bump(this.inFlightByAccount, account, -1)
      outcome()
    }
    return {
      allowed: true,
      retryAfterSeconds: 0,
      attempt: {
        fail: () => settle(() => this.recordFailure(ip, account)),
        succeed: () => settle(() => this.recordSuccess(account)),
        release: () => settle(() => {}),
      },
    }
  }

  /** Attempts reserved by check() and not settled yet (for tests and diagnostics). */
  inFlight(ip: string, account: string): { ip: number; account: number } {
    return { ip: this.inFlightByIp.get(ip) ?? 0, account: this.inFlightByAccount.get(account) ?? 0 }
  }

  recordFailure(ip: string, account: string): void {
    this.ipFailures.hit(ip)
    this.accounts.fail(account)
  }

  recordSuccess(account: string): void {
    this.accounts.succeed(account)
  }
}

function bump(map: Map<string, number>, key: string, delta: number): void {
  const next = (map.get(key) ?? 0) + delta
  if (next > 0) map.set(key, next)
  else map.delete(key)
}
