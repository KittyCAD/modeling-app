import { type Loop, length, signed } from '@src/lib/laserNesting/geometry'
import {
  type Cut,
  measure,
  type Result,
  type Sheet,
  type Stock,
} from '@src/lib/laserNesting/nest'
import JSZip from 'jszip'

export interface Path {
  part: Cut
  loop: Loop
  kind: 'INNER' | 'OUTER'
}
export const mm = (v: number) => String(Number(v.toFixed(5)))
// Disjoint closed paths ordered by increasing enclosed area put each child
// before its containing path, even with parts nested in a cutout.
export function paths(sheet: Sheet): Path[] {
  return sheet.cuts
    .flatMap((part) =>
      part.loops.map(
        (loop, i): Path => ({
          part,
          loop,
          kind: i ? 'INNER' : 'OUTER',
        })
      )
    )
    .map((p) => ({ ...p, size: Math.abs(signed(p.loop)) }))
    .sort((a, b) => a.size - b.size)
}

export function svgPath(loops: Loop[]) {
  return loops
    .map((l) => `M${l.map(([x, y]) => `${mm(x)} ${mm(y)}`).join('L')}Z`)
    .join('')
}

export function svg(sheet: Sheet, stock: Stock) {
  const { width: w, height: h } = stock
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<svg xmlns="http://www.w3.org/2000/svg" width="${mm(w)}mm" height="${mm(h)}mm" viewBox="0 0 ${mm(w)} ${mm(h)}">`,
    `<g transform="translate(0 ${mm(h)}) scale(1 -1)" fill="none" stroke="black" stroke-width="0.01">`,
    ...paths(sheet).map(
      ({ kind, part, loop }, i) =>
        `<path id="${kind}-${i + 1}" data-instance="${part.id}" d="${svgPath([loop])}"/>`
    ),
    '</g>',
    '</svg>',
    '',
  ].join('\n')
}

export function dxf(sheet: Sheet) {
  const out: (number | string)[] = [
    0,
    'SECTION',
    2,
    'HEADER',
    9,
    '$ACADVER',
    1,
    'AC1015',
    9,
    '$INSUNITS',
    70,
    4,
    9,
    '$MEASUREMENT',
    70,
    1,
    0,
    'ENDSEC',
    0,
    'SECTION',
    2,
    'TABLES',
    0,
    'TABLE',
    2,
    'LAYER',
    5,
    '10',
    330,
    '0',
    100,
    'AcDbSymbolTable',
    70,
    3,
  ]
  for (const [i, layer] of ['0', 'INNER', 'OUTER'].entries()) {
    out.push(
      0,
      'LAYER',
      5,
      (0x11 + i).toString(16).toUpperCase(),
      330,
      '10',
      100,
      'AcDbSymbolTableRecord',
      100,
      'AcDbLayerTableRecord',
      2,
      layer,
      70,
      0,
      62,
      [7, 4, 5][i],
      6,
      'CONTINUOUS'
    )
  }
  out.push(0, 'ENDTAB', 0, 'ENDSEC', 0, 'SECTION', 2, 'ENTITIES')
  for (const [index, { loop, kind }] of paths(sheet).entries()) {
    out.push(
      0,
      'LWPOLYLINE',
      5,
      (0x100 + index).toString(16).toUpperCase(),
      100,
      'AcDbEntity',
      8,
      kind,
      100,
      'AcDbPolyline',
      90,
      loop.length,
      70,
      1
    )
    for (const [x, y] of loop) {
      out.push(10, mm(x), 20, mm(y))
    }
  }
  out.push(0, 'ENDSEC', 0, 'EOF')
  return `${out.join('\r\n')}\r\n`
}

function cell(v: string | number) {
  if (typeof v === 'number') {
    return mm(v)
  }
  const text = /^\s*[=+\-@]/.test(v) ? `'${v}` : v
  return `"${text.replaceAll('"', '""')}"`
}
export function sheetName(sheet: Sheet, i: number) {
  return `sheet-${String(i + 1).padStart(2, '0')}-${mm(sheet.thickness)}mm`
}

export async function pack(result: Result) {
  const archive = new JSZip()
  const { sheets, stock } = result
  const rows = [
    [
      'Sheet',
      'Stock',
      'Width mm',
      'Height mm',
      'Thickness mm',
      'Kerf mm',
      'Part',
      'Instance',
      'X mm',
      'Y mm',
      'Rotation deg',
      'Pierces',
      'Cut length mm',
      'Net area mm2',
    ].join(','),
  ]
  const summary = [
    ['Sheet', 'Parts', 'Utilization %', 'Cut length mm', 'Pierces'].join(','),
  ]
  for (const [i, sheet] of sheets.entries()) {
    const name = sheetName(sheet, i)
    const totals = measure(sheet, stock)
    summary.push(
      [
        name,
        sheet.cuts.length,
        totals.utilization * 100,
        totals.length,
        totals.pierces,
      ]
        .map(cell)
        .join(',')
    )
    archive.file(`${name}.svg`, svg(sheet, stock))
    archive.file(`${name}.dxf`, dxf(sheet))
    for (const part of sheet.cuts) {
      rows.push(
        [
          name,
          stock.material,
          stock.width,
          stock.height,
          sheet.thickness,
          stock.kerf,
          part.label,
          part.id,
          part.x,
          part.y,
          part.rotation,
          part.loops.length,
          length(part.loops),
          part.area,
        ]
          .map(cell)
          .join(',')
      )
    }
  }
  archive.file('parts.csv', `${rows.join('\r\n')}\r\n`)
  archive.file('sheets.csv', `${summary.join('\r\n')}\r\n`)
  archive.file(
    'layout.json',
    JSON.stringify(
      {
        units: 'mm',
        geometry: stock.kerf
          ? 'kerf-compensated centerlines'
          : 'nominal contours',
        stock,
        sheets: sheets.map((s) => ({
          thickness: s.thickness,
          placement: s.cuts.map(({ id, label, x, y, rotation }) => ({
            id,
            label,
            x,
            y,
            rotation,
          })),
        })),
      },
      null,
      2
    )
  )
  return archive.generateAsync({ type: 'blob', compression: 'DEFLATE' })
}

export function download(
  name: string,
  data: string | Blob,
  mime = 'application/octet-stream'
) {
  const url = URL.createObjectURL(
    typeof data === 'string' ? new Blob([data], { type: mime }) : data
  )
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
}
