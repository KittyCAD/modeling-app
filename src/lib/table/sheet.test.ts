import { expect, it } from 'vitest'
import { readCsv } from '@src/lib/table/csv'
import { columnName, copyRange, rangeBetween } from '@src/lib/table/sheet'

it('keeps CSV field text and row positions, including a ragged first row', () => {
  const [sheet] = readCsv(
    '\uFEFF001, 012 \r\n\r\n"Nut, M8","a ""quote""\nb",'
  ).sheets
  expect(sheet.rows).toEqual([
    ['001', ' 012 '],
    [''],
    ['Nut, M8', 'a "quote"\nb', ''],
  ])
  const range = rangeBetween({ row: 2, column: 2 }, { row: 0, column: 0 })
  expect(copyRange(sheet, range)).toBe(
    '001\t 012 \t\n\t\t\nNut, M8\t"a ""quote""\nb"\t'
  )
})

it('rejects an unterminated quoted field', () => {
  expect(() => readCsv('a,"b')).toThrow()
})

it('labels columns beyond Z', () => {
  expect([25, 26, 701, 702].map(columnName)).toEqual(['Z', 'AA', 'ZZ', 'AAA'])
})
