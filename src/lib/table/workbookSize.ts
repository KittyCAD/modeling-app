import { unzipSync } from 'fflate'
import { SaxesParser } from 'saxes'
import { maxWorkbookBytes } from '@src/lib/table/sheet'

const maxCells = 5_000_000

// The reader pads sparse worksheets into rectangles. Measure actual addresses
// before it allocates those rows, since Excel's dimension hint is optional.
function sheetSize(xml: string) {
  let row = 0
  let column = 0
  let width = 0
  const parser = new SaxesParser({ xmlns: true })
  parser.on('opentag', ({ local, attributes }) => {
    const ref = attributes.r?.value
    if (local === 'row') {
      row = ref ? Math.max(row, Number(ref)) : row + 1
      column = 0
    } else if (local === 'c') {
      if (ref) {
        const address = /^([A-Z]+)(\d+)$/.exec(ref)
        if (!address) {
          width = Infinity
          return
        }
        row = Math.max(row, Number(address[2]))
        column = 0
        for (const char of address[1]) {
          column = column * 26 + char.charCodeAt(0) - 64
        }
      } else {
        column++
      }
      width = Math.max(width, column)
    }
  })
  parser.write(xml).close()
  return row * Math.max(1, width)
}

export function workbookTooLarge(bytes: Uint8Array) {
  let total = 0
  const files = unzipSync(bytes, {
    filter({ name, originalSize }) {
      if (name.endsWith('.xml') || name.endsWith('.xml.rels')) {
        total += originalSize
      }
      return total <= maxWorkbookBytes && name.endsWith('.xml')
    },
  })
  if (total > maxWorkbookBytes) return true
  let cells = 0
  const decoder = new TextDecoder()
  for (const file of Object.values(files)) {
    const xml = decoder.decode(file)
    if (!xml.includes('<sheetData') && !xml.includes(':sheetData')) continue
    cells += sheetSize(xml)
    if (!Number.isFinite(cells) || cells > maxCells) return true
  }
  return false
}
