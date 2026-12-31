import type { BillOfMaterials } from '@src/lib/billOfMaterials/billOfMaterials'
import { fields } from '@src/lib/billOfMaterials/details'

function cell(value: string) {
  // Spreadsheets evaluate formulas even in quoted fields.
  const text = /^\s*[=+@-]/.test(value) ? "'" + value : value
  return '"' + text.replaceAll('"', '""') + '"'
}

export function bomCsv(report: BillOfMaterials) {
  const rows = [
    ['Part', 'File', ...fields.map(({ label }) => label), 'Quantity', 'Report'],
    ...report.parts.map((part) => [
      part.name,
      part.file,
      ...fields.map(({ key }) => part.details?.get(key) ?? ''),
      part.quantity?.toString() ?? 'Unknown',
      report.total === null ? 'Partial BOM' : 'Direct imports',
    ]),
  ]
  if (report.total !== null) {
    rows.push([
      'Total pieces',
      '',
      ...fields.map(() => ''),
      String(report.total),
      'Direct imports',
    ])
  }
  return rows.map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n'
}
