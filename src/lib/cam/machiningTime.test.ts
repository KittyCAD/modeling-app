import {
  formatMachiningDuration,
  parseMachiningTime,
} from '@src/lib/cam/machiningTime'
import { expect, it } from 'vitest'

it('reads program and total times from the saved report without inferring missing times', () => {
  const report = [
    'Estimated machining time (rapid rate 3000 mm/min)',
    '  Operation (NC file)                           Hours',
    '  04-top-drill-blind-3.175mm.nc                 0.095 h',
    '  Total                                        56.379 h',
    'Uses programmed feeds. Acceleration, initial positioning, tool changes and re-fixturing are excluded.',
  ].join('\r\n')
  expect(parseMachiningTime(report)).toEqual({
    programs: new Map([['04-top-drill-blind-3.175mm.nc', 0.095]]),
    totalHours: 56.379,
    rapidRate: 3000,
    reportsExclusions: true,
  })
  expect(
    parseMachiningTime('12 blind holes, 7 mm each').totalHours
  ).toBeUndefined()
  expect(formatMachiningDuration(0.095)).toBe('5 min 42 s')
})
