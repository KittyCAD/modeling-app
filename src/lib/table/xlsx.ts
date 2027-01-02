import readXlsxFile, {
  type CellValue,
} from 'read-excel-file/universal-single-thread'
import { workbookTooLarge } from '@src/lib/table/workbookSize'
import { sheet, type TableData } from '@src/lib/table/sheet'

function displayValue(value: CellValue<string> | null) {
  if (value === null) return ''
  if (value instanceof Date)
    return value.toISOString().replace(/T00:00:00\.000Z$/, '')
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE'
  return value
}

export async function readWorkbook(bytes: Uint8Array): Promise<TableData> {
  if (workbookTooLarge(bytes))
    return Promise.reject(new RangeError('Workbook too large'))
  const sheets = await readXlsxFile(bytes, {
    trim: false,
    parseNumber: (text) => text,
  })
  return {
    sheets: sheets.map(({ sheet: name, data }) =>
      sheet(
        name,
        data.map((row) => row.map(displayValue))
      )
    ),
  }
}
