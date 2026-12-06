// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import { drizzle, type MySql2Database } from 'drizzle-orm/mysql2'
import mysql from 'mysql2'
import type { RowDataPacket } from 'mysql2'
import type { PoolConnection } from 'mysql2/promise'
import { DB_ERRNO, HttpError, dbErrno, isDbUnavailable, isTransientDbConflict } from '../lib/errors'
import { utcLogStamp } from '../lib/util'

function positiveIntEnv(name: string, fallback: number): number {
  const value = Number(process.env[name])
  return Number.isInteger(value) && value > 0 ? value : fallback
}

/** Longest a single query may run before the request fails with 503. */
export const DB_QUERY_TIMEOUT_MS = positiveIntEnv('DB_QUERY_TIMEOUT_MS', 8000)
/** Longest the TCP connect + MariaDB handshake may take. */
export const DB_CONNECT_TIMEOUT_MS = positiveIntEnv('DB_CONNECT_TIMEOUT_MS', 5000)
/** Longest a request waits for a free pooled connection. */
export const DB_ACQUIRE_TIMEOUT_MS = positiveIntEnv('DB_ACQUIRE_TIMEOUT_MS', 5000)
/** Row-lock wait inside the app's transactions (MariaDB default: 50 s). */
const DB_LOCK_WAIT_TIMEOUT_S = 5

const rawPool = mysql.createPool({
  host: process.env.DB_HOST ?? '127.0.0.1',
  port: Number(process.env.DB_PORT ?? 3306),
  user: process.env.DB_USER ?? 'agreement_app',
  password: process.env.DB_PASSWORD ?? '',
  database: process.env.DB_NAME ?? 'agreement_repository',
  // DATETIME values are UTC and come back as Date objects (serialised as ISO
  // with Z). DATE values come back as plain 'yyyy-MM-dd' strings so they are
  // never shifted by a time zone.
  timezone: 'Z',
  dateStrings: ['DATE'],
  connectionLimit: 10,
  connectTimeout: DB_CONNECT_TIMEOUT_MS,
  enableKeepAlive: true,
})

// Every pooled connection runs in UTC, so CURRENT_TIMESTAMP defaults,
// UTC_DATE() and NOW() all agree regardless of the server's own zone.
// A connection that cannot switch to UTC is logged and destroyed, never used.
// Row-lock waits are kept short so a conflicting request fails fast (and is
// retried by withTransaction) instead of holding a connection for 50 s.
rawPool.on('connection', (connection) => {
  connection.query(`SET time_zone = '+00:00', innodb_lock_wait_timeout = ${DB_LOCK_WAIT_TIMEOUT_S}`, (error) => {
    if (error) {
      console.error(`${utcLogStamp()} SET time_zone failed; destroying connection`, error)
      connection.destroy()
    }
  })
})

const promisePool = rawPool.promise()

/**
 * The pool without per-query timeouts. Only for schema migrations at startup,
 * where an ALTER TABLE on a large table may legitimately take longer.
 */
export const untimedPool = promisePool

type QueryFn = (sql: unknown, values?: unknown) => Promise<unknown>

/** Connections whose socket failed or timed out: destroyed, never reused. */
const brokenConnections = new WeakSet<object>()

function withQueryTimeout(sql: unknown, timeout = DB_QUERY_TIMEOUT_MS) {
  return typeof sql === 'string' ? { sql, timeout } : { timeout, ...(sql as object) }
}

/** Return a connection to the pool, or destroy it when it can no longer be trusted. */
function releaseConnection(conn: PoolConnection) {
  if (brokenConnections.has(conn)) conn.destroy()
  else conn.release()
}

/** True when the connection (or its timed wrapper) failed or timed out. */
export function isBrokenConnection(conn: object): boolean {
  return brokenConnections.has(conn)
}

/** Grace on top of the driver's own query timeout before the client-side timer fires. */
const CLIENT_TIMER_GRACE_MS = 1000

/**
 * Run a query, but give up after timeoutMs even if the driver never answers
 * (its own per-query timeout normally fires first). The error carries the
 * driver's timeout code so it maps to 503.
 */
async function raceTimer<T>(pending: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(Object.assign(new Error('Query timed out (client-side timer)'), { code: 'PROTOCOL_SEQUENCE_TIMEOUT' })),
      timeoutMs,
    )
  })
  try {
    return await Promise.race([pending, timeout])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Wrap a connection so query/execute carry a timeout and failures mark it
 * broken. beginTransaction/commit/rollback are not exposed: they bypass the
 * timeout, so transactions use START TRANSACTION / COMMIT / ROLLBACK queries.
 * Exported for tests; the app gets wrapped connections from `pool`.
 */
export function timedConnection(conn: PoolConnection, queryTimeoutMs = DB_QUERY_TIMEOUT_MS): PoolConnection {
  const wrapper: PoolConnection = new Proxy(conn, {
    get(target, prop) {
      if (prop === 'query' || prop === 'execute') {
        const call = (target[prop] as unknown as QueryFn).bind(target)
        return async (sql: unknown, values?: unknown) => {
          try {
            const pending = call(withQueryTimeout(sql, queryTimeoutMs), values)
            // A late result or error after the timer fired is ignored.
            pending.catch(() => undefined)
            return await raceTimer(pending, queryTimeoutMs + CLIENT_TIMER_GRACE_MS)
          } catch (error) {
            if (isDbUnavailable(error)) {
              brokenConnections.add(target)
              brokenConnections.add(wrapper)
            }
            throw error
          }
        }
      }
      if (prop === 'release') return () => releaseConnection(target)
      if (prop === 'beginTransaction' || prop === 'commit' || prop === 'rollback') {
        return () => Promise.reject(new Error(`${String(prop)}() has no timeout; use withTransaction`))
      }
      const value = Reflect.get(target, prop, target)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
  return wrapper
}

/** Take a pooled connection, failing with POOL_ACQUIRE_TIMEOUT when none frees up in time. */
async function acquireConnection(): Promise<PoolConnection> {
  const pending = promisePool.getConnection()
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(Object.assign(new Error('Timed out waiting for a database connection'), { code: 'POOL_ACQUIRE_TIMEOUT' })),
      DB_ACQUIRE_TIMEOUT_MS,
    )
  })
  try {
    return timedConnection(await Promise.race([pending, timeout]))
  } catch (error) {
    // A connection that arrives after we gave up goes straight back.
    pending.then((late) => late.release(), () => undefined)
    throw error
  } finally {
    clearTimeout(timer)
  }
}

/**
 * The app's pool: every query has a client-side timeout (DB_QUERY_TIMEOUT_MS)
 * and waiting for a connection is bounded too, so a stalled or unreachable
 * database turns into a quick 503 instead of a hanging request.
 */
export const pool: typeof promisePool = new Proxy(promisePool, {
  get(target, prop) {
    if (prop === 'getConnection') return acquireConnection
    if (prop === 'query' || prop === 'execute') {
      return async (sql: unknown, values?: unknown) => {
        const conn = await acquireConnection()
        try {
          return await (conn[prop] as unknown as QueryFn)(sql, values)
        } finally {
          conn.release()
        }
      }
    }
    const value = Reflect.get(target, prop, target)
    return typeof value === 'function' ? value.bind(target) : value
  },
})

export const db = drizzle(pool, { mode: 'default' })

/** Any Drizzle handle: the pool-wide `db` or one bound to a transaction connection. */
export type Executor = MySql2Database<Record<string, never>>
export type TxContext = { conn: PoolConnection; tx: Executor }

/** Retries after a deadlock (1213) or lock-wait timeout (1205). */
export const TRANSACTION_RETRIES = 3

/** Back-off before retry number `retry` (1-based): 25, 50, 100 ms, each scaled by 0.5-1.5 jitter. */
export function transactionRetryDelayMs(retry: number, random: () => number = Math.random): number {
  return Math.round(25 * 2 ** (retry - 1) * (0.5 + random()))
}

/**
 * Run fn inside one transaction. Commits on success, rolls back on any error.
 * When MariaDB picks the transaction as a deadlock victim (or a row-lock wait
 * times out), the whole transaction is rolled back and fn runs again, up to
 * TRANSACTION_RETRIES times with jittered back-off; fn must therefore not
 * have side effects outside the database.
 */
export async function withTransaction<T>(fn: (ctx: TxContext) => Promise<T>): Promise<T> {
  for (let retry = 0; ; retry++) {
    try {
      return await runTransactionOnce(fn)
    } catch (error) {
      if (!isTransientDbConflict(error) || retry >= TRANSACTION_RETRIES) throw error
      await new Promise((resolve) => setTimeout(resolve, transactionRetryDelayMs(retry + 1)))
    }
  }
}

/**
 * One attempt. START TRANSACTION, COMMIT and ROLLBACK go through the timed
 * query path like every other statement, so a stalled database fails the
 * request within DB_QUERY_TIMEOUT_MS instead of hanging it. A connection that
 * failed is not rolled back (the call would stall too): it is destroyed on
 * release, and the server rolls the transaction back when the session ends.
 */
async function runTransactionOnce<T>(fn: (ctx: TxContext) => Promise<T>): Promise<T> {
  return runTransactionOn(await pool.getConnection(), fn)
}

/** One transaction on an already acquired (timed) connection, which it releases. Exported for tests. */
export async function runTransactionOn<T>(conn: PoolConnection, fn: (ctx: TxContext) => Promise<T>): Promise<T> {
  try {
    await conn.query('START TRANSACTION')
    const tx = drizzle(conn, { mode: 'default' }) as unknown as Executor
    const result = await fn({ conn, tx })
    await conn.query('COMMIT')
    return result
  } catch (error) {
    if (!isBrokenConnection(conn)) {
      try {
        await conn.query('ROLLBACK')
      } catch (rollbackError) {
        console.error(`${utcLogStamp()} rollback failed`, rollbackError)
      }
    }
    throw error
  } finally {
    conn.release()
  }
}

/** Retry fn when it fails on a unique-key race (errno 1062), e.g. generated codes. */
export async function retryOnDuplicate<T>(fn: () => Promise<T>, attempts = 3): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn()
    } catch (error) {
      if (dbErrno(error) !== DB_ERRNO.DUPLICATE_ENTRY || attempt >= attempts) throw error
    }
  }
}

/** Run fn and turn a unique-key violation into a 409 with a specific message. */
export async function onDuplicate<T>(fn: () => Promise<T>, message: string): Promise<T> {
  try {
    return await fn()
  } catch (error) {
    if (dbErrno(error) === DB_ERRNO.DUPLICATE_ENTRY) throw new HttpError(409, message)
    throw error
  }
}

export async function queryRows(statement: string, params: unknown[] = []) {
  const [rows] = await pool.query<RowDataPacket[]>(statement, params)
  return rows
}
