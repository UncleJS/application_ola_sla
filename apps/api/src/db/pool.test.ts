// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import { describe, expect, test } from 'bun:test'
import type { PoolConnection } from 'mysql2/promise'
import { TRANSACTION_RETRIES, isBrokenConnection, runTransactionOn, timedConnection, transactionRetryDelayMs } from './pool'

/** A fake driver connection: records statements; `hang` lists statements that never answer. */
function fakeConnection(hang: string[] = []) {
  const log: string[] = []
  const state = { released: false, destroyed: false }
  const raw = {
    query(sql: unknown) {
      const text = typeof sql === 'string' ? sql : String((sql as { sql: string }).sql)
      log.push(text)
      if (hang.includes(text)) return new Promise(() => undefined)
      return Promise.resolve([[], []])
    },
    execute(sql: unknown) {
      return raw.query(sql)
    },
    release() {
      state.released = true
    },
    destroy() {
      state.destroyed = true
    },
    beginTransaction: () => Promise.resolve(),
    commit: () => Promise.resolve(),
    rollback: () => Promise.resolve(),
  }
  return { conn: timedConnection(raw as unknown as PoolConnection, 30), log, state }
}

describe('transactionRetryDelayMs', () => {
  test('backs off exponentially with jitter between 50% and 150%', () => {
    expect(transactionRetryDelayMs(1, () => 0)).toBe(13)
    expect(transactionRetryDelayMs(1, () => 0.5)).toBe(25)
    expect(transactionRetryDelayMs(2, () => 0.5)).toBe(50)
    expect(transactionRetryDelayMs(3, () => 0.5)).toBe(100)
    expect(transactionRetryDelayMs(3, () => 0.999)).toBeLessThanOrEqual(150)
  })
  test('the total worst-case wait stays well under a request timeout', () => {
    let total = 0
    for (let retry = 1; retry <= TRANSACTION_RETRIES; retry++) total += transactionRetryDelayMs(retry, () => 1)
    expect(total).toBeLessThan(1000)
  })
})

describe('transactions on a stalled database', () => {
  const elapsed = async (run: () => Promise<unknown>) => {
    const t0 = performance.now()
    const outcome = await run().then(() => 'ok', (error: { code?: string }) => error.code ?? 'error')
    return { outcome, ms: performance.now() - t0 }
  }

  test('a hanging START TRANSACTION fails within the timeout, skips ROLLBACK and destroys the connection', async () => {
    const { conn, log, state } = fakeConnection(['START TRANSACTION'])
    const result = await elapsed(() => runTransactionOn(conn, async () => 'never'))
    expect(result.outcome).toBe('PROTOCOL_SEQUENCE_TIMEOUT')
    expect(result.ms).toBeLessThan(3000)
    expect(log).toEqual(['START TRANSACTION'])
    expect(isBrokenConnection(conn)).toBe(true)
    expect(state.destroyed).toBe(true)
    expect(state.released).toBe(false)
  })

  test('a hanging COMMIT fails within the timeout without a ROLLBACK', async () => {
    const { conn, log, state } = fakeConnection(['COMMIT'])
    const result = await elapsed(() => runTransactionOn(conn, async ({ conn: c }) => c.query('SELECT 1')))
    expect(result.outcome).toBe('PROTOCOL_SEQUENCE_TIMEOUT')
    expect(result.ms).toBeLessThan(3000)
    expect(log).toEqual(['START TRANSACTION', 'SELECT 1', 'COMMIT'])
    expect(state.destroyed).toBe(true)
  })

  test('a hanging statement inside the transaction fails fast too', async () => {
    const { conn, log, state } = fakeConnection(['UPDATE x'])
    const result = await elapsed(() => runTransactionOn(conn, async ({ conn: c }) => c.query('UPDATE x')))
    expect(result.outcome).toBe('PROTOCOL_SEQUENCE_TIMEOUT')
    expect(log).toEqual(['START TRANSACTION', 'UPDATE x'])
    expect(state.destroyed).toBe(true)
  })

  test('an application error on a healthy connection is rolled back and the connection reused', async () => {
    const { conn, log, state } = fakeConnection()
    const result = await elapsed(() => runTransactionOn(conn, async () => {
      throw Object.assign(new Error('nope'), { code: 'APP' })
    }))
    expect(result.outcome).toBe('APP')
    expect(log).toEqual(['START TRANSACTION', 'ROLLBACK'])
    expect(state.released).toBe(true)
    expect(state.destroyed).toBe(false)
  })

  test('a successful transaction commits through the timed path', async () => {
    const { conn, log, state } = fakeConnection()
    expect(await runTransactionOn(conn, async () => 42)).toBe(42)
    expect(log).toEqual(['START TRANSACTION', 'COMMIT'])
    expect(state.released).toBe(true)
  })

  test('the untimed driver transaction methods cannot be used by mistake', async () => {
    const { conn } = fakeConnection()
    await expect(conn.beginTransaction()).rejects.toThrow(/no timeout/)
    await expect(conn.commit()).rejects.toThrow(/no timeout/)
    await expect(conn.rollback()).rejects.toThrow(/no timeout/)
  })
})
