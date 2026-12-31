import { parse } from 'csv-parse/browser/esm/sync'
import { sheet, type TableData } from '@src/lib/table/sheet'

export function readCsv(contents: string): TableData {
  const rows = parse(contents, { bom: true, relax_column_count: true })
  return { sheets: [sheet('CSV', rows)] }
}
