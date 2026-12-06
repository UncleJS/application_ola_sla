// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import { describe, expect, test } from 'bun:test'
import { AccountBackoff, LoginGuard, RateLimiter } from './rateLimit'

describe('RateLimiter', () => {
  test('allows up to the limit, then blocks until the window resets', () => {
    let now = 0
    const limiter = new RateLimiter(10, 15 * 60 * 1000, () => now)
    for (let i = 0; i < 10; i++) expect(limiter.hit('ip|a@b.c').allowed).toBe(true)
    const blocked = limiter.hit('ip|a@b.c')
    expect(blocked.allowed).toBe(false)
    expect(blocked.retryAfterSeconds).toBe(900)
    expect(limiter.hit('ip|other@b.c').allowed).toBe(true)
    now = 15 * 60 * 1000
    expect(limiter.hit('ip|a@b.c').allowed).toBe(true)
  })

  test('reset clears the counter', () => {
    const limiter = new RateLimiter(1, 1000, () => 0)
    limiter.hit('k')
    expect(limiter.hit('k').allowed).toBe(false)
    limiter.reset('k')
    expect(limiter.hit('k').allowed).toBe(true)
  })
})

describe('AccountBackoff', () => {
  test('free failures, then doubling lockouts capped at the maximum', () => {
    let now = 0
    const backoff = new AccountBackoff(5, 1000, 8000, 3_600_000, () => now)
    for (let i = 0; i < 5; i++) backoff.fail('a')
    expect(backoff.waitSeconds('a')).toBe(0)
    backoff.fail('a')
    expect(backoff.waitSeconds('a')).toBe(1)
    now += 1000
    backoff.fail('a')
    expect(backoff.waitSeconds('a')).toBe(2)
    now += 2000
    backoff.fail('a')
    expect(backoff.waitSeconds('a')).toBe(4)
    now += 4000
    backoff.fail('a')
    expect(backoff.waitSeconds('a')).toBe(8)
    now += 8000
    backoff.fail('a')
    expect(backoff.waitSeconds('a')).toBe(8)
  })
  test('success and inactivity reset the account', () => {
    let now = 0
    const backoff = new AccountBackoff(1, 1000, 8000, 60_000, () => now)
    backoff.fail('a'); backoff.fail('a')
    expect(backoff.waitSeconds('a')).toBeGreaterThan(0)
    backoff.succeed('a')
    expect(backoff.waitSeconds('a')).toBe(0)
    backoff.fail('a'); backoff.fail('a')
    now += 60_000
    expect(backoff.waitSeconds('a')).toBe(0)
  })
})

describe('LoginGuard', () => {
  test('caps failures per IP across many accounts', () => {
    const guard = new LoginGuard(3, 900_000, () => 0)
    for (let i = 0; i < 3; i++) guard.recordFailure('1.1.1.1', `user${i}@x`)
    expect(guard.check('1.1.1.1', 'fresh@x').allowed).toBe(false)
    expect(guard.check('2.2.2.2', 'fresh@x').allowed).toBe(true)
  })
  test('backs off one account across IPs, independent of the IP cap', () => {
    const now = 0
    const guard = new LoginGuard(100, 900_000, () => now)
    for (let i = 0; i < 6; i++) guard.recordFailure(`10.0.0.${i}`, 'victim@x')
    const blocked = guard.check('9.9.9.9', 'victim@x')
    expect(blocked.allowed).toBe(false)
    expect(blocked.retryAfterSeconds).toBe(1)
    expect(guard.check('9.9.9.9', 'other@x').allowed).toBe(true)
  })
  test('concurrent attempts from one IP are reserved before any outcome is known', () => {
    const guard = new LoginGuard(3, 900_000, () => 0)
    // A parallel burst: every check() runs before any verify settles.
    const burst = Array.from({ length: 10 }, (_, i) => guard.check('1.1.1.1', `user${i}@x`))
    expect(burst.filter((g) => g.allowed)).toHaveLength(3)
    expect(burst.slice(3).every((g) => !g.allowed && g.retryAfterSeconds >= 1)).toBe(true)
    expect(guard.inFlight('1.1.1.1', 'user0@x').ip).toBe(3)
    for (const g of burst) g.attempt?.fail()
    expect(guard.inFlight('1.1.1.1', 'user0@x').ip).toBe(0)
    expect(guard.check('1.1.1.1', 'fresh@x').allowed).toBe(false)
  })
  test('concurrent attempts on one account cannot outrun its free failures', () => {
    const guard = new LoginGuard(1000, 900_000, () => 0)
    const burst = Array.from({ length: 20 }, (_, i) => guard.check(`10.0.0.${i}`, 'victim@x'))
    // 5 free failures + the one that triggers the backoff.
    expect(burst.filter((g) => g.allowed)).toHaveLength(6)
    for (const g of burst) g.attempt?.fail()
    expect(guard.check('9.9.9.9', 'victim@x').allowed).toBe(false)
  })
  test('after the free failures, one attempt at a time per account', () => {
    let now = 0
    const guard = new LoginGuard(1000, 900_000, () => now)
    for (let i = 0; i < 6; i++) guard.recordFailure('10.0.0.1', 'victim@x')
    now += 1000 // the 1 s lockout has passed
    const first = guard.check('10.0.0.2', 'victim@x')
    const second = guard.check('10.0.0.3', 'victim@x')
    expect(first.allowed).toBe(true)
    expect(second.allowed).toBe(false)
    first.attempt?.release()
    expect(guard.check('10.0.0.3', 'victim@x').allowed).toBe(true)
  })
  test('settling is idempotent and success resets the account', () => {
    const guard = new LoginGuard(2, 900_000, () => 0)
    const a = guard.check('1.1.1.1', 'a@x')
    a.attempt?.fail()
    a.attempt?.fail()
    a.attempt?.release()
    expect(guard.inFlight('1.1.1.1', 'a@x')).toEqual({ ip: 0, account: 0 })
    const b = guard.check('1.1.1.1', 'a@x')
    expect(b.allowed).toBe(true)
    b.attempt?.succeed()
    // One IP failure recorded (double fail() counted once), so one more is allowed.
    expect(guard.check('1.1.1.1', 'a@x').allowed).toBe(true)
  })
})
