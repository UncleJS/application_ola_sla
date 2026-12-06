// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS
//
// Checks the live database connection keeps every date in UTC. Needs the pod's MariaDB:
// it runs inside the dev container (where DB_* is set) and is skipped elsewhere.
// The test script runs it with TZ=America/New_York so the API process itself is not UTC.
import { afterAll, describe, expect, test } from 'bun:test'
import type { RowDataPacket } from 'mysql2'

const hasDb = Boolean(process.env.DB_HOST && process.env.DB_PASSWORD)
const { pool } = hasDb ? await import('./pool') : { pool: null }

async function one(sql: string, params: unknown[] = []) {
  const [rows] = await pool!.query<RowDataPacket[]>(sql, params)
  return rows[0]
}

describe.skipIf(!hasDb)('database time zone', () => {
  afterAll(async () => {
    await pool?.end()
  })

  test('the API process itself is not running in UTC', () => {
    expect(new Date('2026-11-08T14:05:09Z').getTimezoneOffset()).not.toBe(0)
  })

  test('server and session time zones are UTC', async () => {
    const row = await one('SELECT @@global.time_zone AS g, @@session.time_zone AS s')
    expect(row.g).toBe('+00:00')
    expect(row.s).toBe('+00:00')
  })

  test('every pooled connection is UTC, not only the first', async () => {
    const conns = await Promise.all(Array.from({ length: 5 }, () => pool!.getConnection()))
    try {
      for (const conn of conns) {
        const [rows] = await conn.query<RowDataPacket[]>('SELECT @@session.time_zone AS s')
        expect(rows[0].s).toBe('+00:00')
      }
    } finally {
      for (const conn of conns) conn.release()
    }
  })

  test('NOW() and CURRENT_TIMESTAMP equal UTC_TIMESTAMP()', async () => {
    const row = await one(
      'SELECT TIMESTAMPDIFF(SECOND, UTC_TIMESTAMP(), NOW()) AS now_diff, ' +
        'TIMESTAMPDIFF(SECOND, UTC_TIMESTAMP(), CURRENT_TIMESTAMP) AS cts_diff, ' +
        'DATEDIFF(UTC_DATE(), CURDATE()) AS date_diff',
    )
    expect(Number(row.now_diff)).toBe(0)
    expect(Number(row.cts_diff)).toBe(0)
    expect(Number(row.date_diff)).toBe(0)
  })

  test('a DATETIME read back is the same UTC instant', async () => {
    const row = await one("SELECT CAST('2026-11-08 14:05:09' AS DATETIME) AS t")
    expect(row.t).toBeInstanceOf(Date)
    expect((row.t as Date).toISOString()).toBe('2026-11-08T14:05:09.000Z')
  })

  test('a DATETIME written from a JS Date is stored as UTC', async () => {
    const row = await one('SELECT DATE_FORMAT(?, "%Y-%m-%d %H:%i:%s") AS t', [new Date('2026-11-08T14:05:09Z')])
    expect(row.t).toBe('2026-11-08 14:05:09')
  })

  test('a DATE comes back as a plain yyyy-MM-dd string, never shifted a day', async () => {
    const row = await one("SELECT CAST('2026-03-01' AS DATE) AS d, CAST('2026-01-01' AS DATE) AS e")
    expect(row.d).toBe('2026-03-01')
    expect(row.e).toBe('2026-01-01')
  })

  test('date columns in tables use the _UTC suffix', async () => {
    // Base tables only: the read views alias some columns back to their old API names.
    const [rows] = await pool!.query<RowDataPacket[]>(
      `SELECT c.table_name AS t, c.column_name AS c
         FROM information_schema.columns c
         JOIN information_schema.tables tb
           ON tb.table_schema = c.table_schema AND tb.table_name = c.table_name
        WHERE c.table_schema = DATABASE() AND tb.table_type = 'BASE TABLE'
          AND c.data_type IN ('date', 'datetime', 'timestamp')`,
    )
    expect(rows.length).toBeGreaterThan(0)
    const missing = rows.filter((r) => !String(r.c).endsWith('_UTC')).map((r) => `${r.t}.${r.c}`)
    expect(missing).toEqual([])
  })
})
