// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import { drizzle, type MySql2Database } from 'drizzle-orm/mysql2'
import mysql from 'mysql2'
import type { RowDataPacket } from 'mysql2'
import type { PoolConnection } from 'mysql2/promise'
import { DB_ERRNO, HttpError, dbErrno } from '../lib/errors'
import { utcLogStamp } from '../lib/util'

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
})

// Every pooled connection runs in UTC, so CURRENT_TIMESTAMP defaults,
// UTC_DATE() and NOW() all agree regardless of the server's own zone.
// A connection that cannot switch to UTC is logged and destroyed, never used.
rawPool.on('connection', (connection) => {
  connection.query("SET time_zone = '+00:00'", (error) => {
    if (error) {
      console.error(`${utcLogStamp()} SET time_zone failed; destroying connection`, error)
      connection.destroy()
    }
  })
})

export const pool = rawPool.promise()

export const db = drizzle(pool, { mode: 'default' })

/** Any Drizzle handle: the pool-wide `db` or one bound to a transaction connection. */
export type Executor = MySql2Database<Record<string, never>>
export type TxContext = { conn: PoolConnection; tx: Executor }

/** Run fn inside one transaction. Commits on success, rolls back on any error. */
export async function withTransaction<T>(fn: (ctx: TxContext) => Promise<T>): Promise<T> {
  const conn = await pool.getConnection()
  try {
    await conn.beginTransaction()
    const tx = drizzle(conn, { mode: 'default' }) as unknown as Executor
    const result = await fn({ conn, tx })
    await conn.commit()
    return result
  } catch (error) {
    try {
      await conn.rollback()
    } catch (rollbackError) {
      console.error(`${utcLogStamp()} rollback failed`, rollbackError)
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
