import type { KclValueView } from '@rust/kcl-lib/bindings/KclValueView'
import type { NumericValueView } from '@rust/kcl-lib/bindings/NumericValueView'
import type { BaseUnit } from '@src/lib/settings/settingsTypes'

interface SheetLength {
  readonly value: number
  readonly unit: BaseUnit
}

/** Evaluated sheets retain the physical length and unit of each oriented side. */
export interface DrawingSheet {
  readonly name: string
  readonly size: string
  readonly width: SheetLength
  readonly height: SheetLength
}

export function readSheetLength({
  n,
  ty,
}: NumericValueView): SheetLength | undefined {
  if (ty.type === 'Default') return { value: n, unit: ty.value.len }
  if (ty.type === 'Known' && ty.value.type === 'Length') {
    return { value: n, unit: ty.value.value }
  }
}

/** Read the public drawing::Sheet record from typed KCL memory. Other declarations are ignored. */
function readSheet(
  name: string,
  value: KclValueView
): DrawingSheet | undefined {
  if (value.type !== 'Sheet') return
  const width = readSheetLength(value.value.width)
  const height = readSheetLength(value.value.height)
  if (!width || !height) return
  return { name, size: value.value.name, width, height }
}

export function getDrawingSheets(
  variables: Record<string, KclValueView | undefined>
) {
  const sheets: DrawingSheet[] = []
  for (const [name, value] of Object.entries(variables)) {
    if (!value) continue
    const sheet = readSheet(name, value)
    if (sheet) sheets.push(sheet)
  }
  return sheets
}
