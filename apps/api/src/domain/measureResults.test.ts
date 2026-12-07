// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import { describe, expect, test } from 'bun:test'
import { HttpError } from '../lib/errors'
import {
  checkImport,
  checkResult,
  compareDecimal,
  higherIsBetter,
  IMPORT_MAX_ROWS,
  importProblemSummary,
  monthRange,
  parseCsv,
  periodsOverlap,
  resultStatus,
  summariseCompliance,
  type ComplianceRow,
  type ImportMeasure,
} from './measureResults'

const TODAY = '2026-12-07'

describe('compareDecimal', () => {
  test('compares exactly, beyond double precision', () => {
    expect(compareDecimal('99999999999999.9999', '99999999999999.9998')).toBe(1)
    expect(compareDecimal('1.5', '1.50')).toBe(0)
    expect(compareDecimal('-2', '-10')).toBe(1)
    expect(compareDecimal('-0.5', '0')).toBe(-1)
    expect(compareDecimal('0', '-0')).toBe(0)
    expect(compareDecimal('10', '9.9999')).toBe(1)
    expect(compareDecimal('007', '7')).toBe(0)
  })
})

describe('direction and status', () => {
  const availability = { targetValue: '99.9', thresholdValue: '99.5', higherIsBetter: null }
  const response = { targetValue: '4', thresholdValue: '8', higherIsBetter: null }

  test('automatic direction follows the threshold, else higher is better', () => {
    expect(higherIsBetter(availability)).toBe(true)
    expect(higherIsBetter(response)).toBe(false)
    expect(higherIsBetter({ targetValue: '4', thresholdValue: null, higherIsBetter: null })).toBe(true)
    expect(higherIsBetter({ ...response, higherIsBetter: 1 })).toBe(true)
    expect(higherIsBetter({ ...availability, higherIsBetter: false })).toBe(false)
  })

  test('higher is better: met, at risk, breached', () => {
    expect(resultStatus('99.95', availability)).toBe('MET')
    expect(resultStatus('99.9', availability)).toBe('MET')
    expect(resultStatus('99.7', availability)).toBe('AT_RISK')
    expect(resultStatus('99.5', availability)).toBe('AT_RISK')
    expect(resultStatus('99.4999', availability)).toBe('BREACHED')
  })

  test('lower is better: met, at risk, breached', () => {
    expect(resultStatus('3', response)).toBe('MET')
    expect(resultStatus('4', response)).toBe('MET')
    expect(resultStatus('6', response)).toBe('AT_RISK')
    expect(resultStatus('8.0001', response)).toBe('BREACHED')
  })

  test('a threshold on the better side is ignored; no target is NO_TARGET', () => {
    const odd = { targetValue: '4', thresholdValue: '8', higherIsBetter: true }
    expect(resultStatus('5', odd)).toBe('MET')
    expect(resultStatus('3', odd)).toBe('BREACHED')
    expect(resultStatus('3', { targetValue: '4', thresholdValue: null, higherIsBetter: null })).toBe('BREACHED')
    expect(resultStatus('3', { targetValue: null, thresholdValue: '1', higherIsBetter: null })).toBe('NO_TARGET')
  })
})

describe('checkResult', () => {
  test('accepts and cleans a valid result', () => {
    expect(checkResult({ periodStart: '2026-11-01', periodEnd: '2026-11-30', actualValue: ' 99.50 ', notes: '  ' }, TODAY)).toEqual({
      value: { periodStart: '2026-11-01', periodEnd: '2026-11-30', actualValue: '99.5', notes: null },
    })
  })

  test('reports every problem', () => {
    const result = checkResult({ periodStart: '2026-02-30', periodEnd: '2026-01-01', actualValue: '1,5', notes: 'x'.repeat(1001) }, TODAY)
    expect('problems' in result && result.problems).toEqual([
      'periodStart must be a valid date in yyyy-MM-dd format.',
      'actualValue must be a number.',
      'notes allows at most 1000 characters.',
    ])
    const order = checkResult({ periodStart: '2026-12-01', periodEnd: '2026-11-30', actualValue: '' }, TODAY)
    expect('problems' in order && order.problems).toEqual(['periodEnd must not be before periodStart.', 'actualValue is required.'])
  })

  test('future periods and out-of-range dates are refused', () => {
    const future = checkResult({ periodStart: '2026-12-08', periodEnd: '2026-12-31', actualValue: 1 }, TODAY)
    expect('problems' in future && future.problems[0]).toContain('must not be in the future')
    const early = checkResult({ periodStart: '1999-12-31', periodEnd: '2000-01-31', actualValue: 1 }, TODAY)
    expect('problems' in early && early.problems[0]).toContain('between 2000-01-01')
  })

  test('periods overlap when they share a day', () => {
    expect(periodsOverlap({ periodStart: '2026-01-01', periodEnd: '2026-01-31' }, { periodStart: '2026-01-31', periodEnd: '2026-02-28' })).toBe(true)
    expect(periodsOverlap({ periodStart: '2026-01-01', periodEnd: '2026-01-31' }, { periodStart: '2026-02-01', periodEnd: '2026-02-28' })).toBe(false)
  })
})

describe('parseCsv', () => {
  test('quotes, escaped quotes, CRLF, BOM and blank lines', () => {
    const text = '﻿a,b\r\n"x, y","say ""hi"""\r\n\r\n"multi\nline",2\n'
    expect(parseCsv(text)).toEqual([
      { line: 1, fields: ['a', 'b'] },
      { line: 2, fields: ['x, y', 'say "hi"'] },
      { line: 4, fields: ['multi\nline', '2'] },
    ])
  })

  test('an unclosed quote is an error', () => {
    expect(() => parseCsv('a,b\n"open,1\n')).toThrow(HttpError)
  })
})

const measure = (over: Partial<ImportMeasure> = {}): ImportMeasure => ({
  agreementMeasureId: 1,
  measureName: 'Availability',
  targetValue: '99.9',
  thresholdValue: '99.5',
  higherIsBetter: null,
  existing: [],
  ...over,
})

describe('checkImport', () => {
  test('a valid single-measure file, columns in any order and spelling', () => {
    const report = checkImport('Actual Value,period-start,PERIOD_END,notes\n99.95,2026-10-01,2026-10-31,ok\n99.2,2026-11-01,2026-11-30,\n', { single: measure(), today: TODAY })
    expect(report.valid).toBe(true)
    expect(report.rows.map((r) => [r.line, r.actualValue, r.statusCode, r.notes])).toEqual([
      [2, '99.95', 'MET', 'ok'],
      [3, '99.2', 'BREACHED', null],
    ])
  })

  test('rows overlapping stored results or each other are refused', () => {
    const report = checkImport(
      'period_start,period_end,actual_value\n2026-10-15,2026-10-20,1\n2026-11-01,2026-11-30,1\n2026-11-30,2026-12-01,1\n',
      { single: measure({ existing: [{ periodStart: '2026-10-01', periodEnd: '2026-10-31' }] }), today: TODAY },
    )
    expect(report.valid).toBe(false)
    expect(report.rows.map((r) => r.problems)).toEqual([
      ['Overlaps the recorded result for 2026-10-01 to 2026-10-31.'],
      [],
      ['Overlaps another row in this file (2026-11-01 to 2026-11-30).'],
    ])
    expect(importProblemSummary(report)).toContain('2 rows have problems')
  })

  test('version imports match measure names case-insensitively', () => {
    const measures = [measure(), measure({ agreementMeasureId: 2, measureName: 'Response time', targetValue: '4', thresholdValue: '8' })]
    const report = checkImport('measure_name,period_start,period_end,actual_value\n response TIME ,2026-11-01,2026-11-30,6\nAvailability,2026-11-01,2026-11-30,100\nMissing,2026-11-01,2026-11-30,1\n,2026-11-01,2026-11-30,1\n', { measures, today: TODAY })
    expect(report.rows.map((r) => [r.agreementMeasureId, r.statusCode, r.problems])).toEqual([
      [2, 'AT_RISK', []],
      [1, 'MET', []],
      [null, null, ['No active measure named "Missing" on this version.']],
      [null, null, ['measure_name is required.']],
    ])
  })

  test('the same period on two measures is fine', () => {
    const measures = [measure(), measure({ agreementMeasureId: 2, measureName: 'Other' })]
    const report = checkImport('measure_name,period_start,period_end,actual_value\nAvailability,2026-11-01,2026-11-30,1\nOther,2026-11-01,2026-11-30,1\n', { measures, today: TODAY })
    expect(report.valid).toBe(true)
  })

  test('header and size problems stop the whole file', () => {
    expect(() => checkImport('', { single: measure(), today: TODAY })).toThrow('empty')
    expect(() => checkImport('period_start,period_end,actual_value\n', { single: measure(), today: TODAY })).toThrow('no rows')
    expect(() => checkImport('period_start,period_end\n1,2\n', { single: measure(), today: TODAY })).toThrow('Missing column: actual_value')
    expect(() => checkImport('period_start,period_end,actual_value,owner\n', { single: measure(), today: TODAY })).toThrow('Unknown column "owner"')
    expect(() => checkImport('measure_name,period_start,period_end,actual_value\n', { single: measure(), today: TODAY })).toThrow('Unknown column')
    expect(() => checkImport('period_start,period_start,period_end,actual_value\n', { single: measure(), today: TODAY })).toThrow('appears twice')
    const big = `period_start,period_end,actual_value\n${'2026-01-01,2026-01-01,1\n'.repeat(IMPORT_MAX_ROWS + 1)}`
    expect(() => checkImport(big, { single: measure(), today: TODAY })).toThrow(`At most ${IMPORT_MAX_ROWS}`)
  })

  test('problemCount counts rows, and a trailing empty header cell is ignored', () => {
    const report = checkImport(
      'period_start,period_end,actual_value,\n2026-02-30,2026-01-01,x,\n2026-11-01,2026-11-30,99.9,\n2026-10-01,2026-10-31,1,oops\n',
      { single: measure(), today: TODAY },
    )
    expect(report.rows[0].problems.length).toBeGreaterThan(1)
    expect(report.rows[1].problems).toEqual([])
    expect(report.rows[2].problems).toEqual(['Has a value in a column without a name.'])
    expect(report.problemCount).toBe(2)
    expect(() => checkImport('period_start,,period_end,actual_value\n', { single: measure(), today: TODAY })).toThrow('Column 2 of the header has no name')
  })

  test('a period recorded on another version names that version', () => {
    const report = checkImport('period_start,period_end,actual_value\n2026-11-01,2026-11-30,1\n', {
      single: measure({ existing: [{ periodStart: '2026-11-15', periodEnd: '2026-12-01', versionNumber: 3 }] }),
      today: TODAY,
    })
    expect(report.rows[0].problems).toEqual(['Overlaps the recorded result for 2026-11-15 to 2026-12-01 on version 3.'])
  })

  test('notes must be valid Unicode', () => {
    const result = checkResult({ periodStart: '2026-11-01', periodEnd: '2026-11-30', actualValue: 1, notes: 'bad \ud800 text' }, TODAY)
    expect('problems' in result && result.problems).toEqual(['notes is not valid Unicode text.'])
  })

  test('a row with the wrong number of values is reported', () => {
    const report = checkImport('period_start,period_end,actual_value\n2026-11-01,2026-11-30\n', { single: measure(), today: TODAY })
    expect(report.rows[0].problems).toContain('Expected 3 values, found 2.')
    expect(report.rows[0].problems).toContain('actual_value is required.')
  })
})

describe('compliance', () => {
  test('monthRange counts back from the current month across years', () => {
    expect(monthRange('2026-02-15', 4)).toEqual(['2025-11', '2025-12', '2026-01', '2026-02'])
    expect(monthRange('2026-12-07', 1)).toEqual(['2026-12'])
  })

  test('summarises by agreement, team and month; at risk counts as compliant', () => {
    const row = (agreementId: number, periodEnd: string, statusCode: ComplianceRow['statusCode'], team: number | null = 1): ComplianceRow => ({
      agreementId,
      agreementCode: `AG-${agreementId}`,
      agreementTitle: `Agreement ${agreementId}`,
      owningTeamId: team,
      owningTeamName: team ? `Team ${team}` : null,
      periodEnd,
      statusCode,
    })
    const rows = [
      row(1, '2026-11-30', 'MET'),
      row(1, '2026-12-05', 'AT_RISK'),
      row(1, '2026-12-06', 'BREACHED'),
      row(1, '2026-12-06', 'NO_TARGET'),
      row(2, '2026-11-30', 'MET', null),
      row(2, '2025-01-31', 'BREACHED', null),
    ]
    const summary = summariseCompliance(rows, ['2026-11', '2026-12'])
    expect(summary.overall).toEqual({ met: 2, atRisk: 1, breached: 1, noTarget: 1, assessed: 4, compliancePct: 75 })
    expect(summary.months.map((m) => [m.month, m.compliancePct])).toEqual([['2026-11', 100], ['2026-12', 50]])
    expect(summary.agreements.map((a) => [a.agreementCode, a.compliancePct, a.trend.map((t) => t.compliancePct)])).toEqual([
      ['AG-1', 66.7, [100, 50]],
      ['AG-2', 100, [100, null]],
    ])
    expect(summary.teams.map((t) => [t.owningTeamName, t.compliancePct])).toEqual([['Team 1', 66.7], [null, 100]])
  })
})
