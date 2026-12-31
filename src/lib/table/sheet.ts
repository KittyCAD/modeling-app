export const maxWorkbookBytes = 64 * 1024 * 1024

export type Sheet = {
  name: string
  rows: string[][]
  columnCount: number
}

export type TableData = { sheets: Sheet[] }

export function sheet(name: string, rows: string[][]): Sheet {
  const columnCount = rows.reduce((max, row) => Math.max(max, row.length), 0)
  return { name, rows, columnCount }
}

export type Cell = { row: number; column: number }

export function columnName(index: number) {
  let name = ''
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    name = String.fromCharCode(65 + ((n - 1) % 26)) + name
  }
  return name
}

export function cellName(cell: Cell) {
  return columnName(cell.column) + (cell.row + 1)
}

export function rangeBetween(a: Cell, b: Cell) {
  return {
    top: Math.min(a.row, b.row),
    bottom: Math.max(a.row, b.row),
    left: Math.min(a.column, b.column),
    right: Math.max(a.column, b.column),
  }
}

export function copyRange(
  sheet: Sheet,
  range: ReturnType<typeof rangeBetween>
) {
  const { top, bottom, left, right } = range
  if (top === bottom && left === right) return sheet.rows[top][left] ?? ''
  const lines: string[] = []
  for (let row = top; row <= bottom; row++) {
    const values: string[] = []
    for (let column = left; column <= right; column++) {
      const value = sheet.rows[row][column] ?? ''
      values.push(
        /[\t\n\r"]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value
      )
    }
    lines.push(values.join('\t'))
  }
  return lines.join('\n')
}
