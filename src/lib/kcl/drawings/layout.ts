import type { KclValueView } from '@rust/kcl-lib/bindings/KclValueView'
import type { ProjectionView } from '@rust/kcl-lib/bindings/ProjectionView'

type Value = KclValueView | undefined
function record(value: Value): Record<string, Value> {
  return value?.type === 'Object' ? value.value : {}
}
function list(value: Value) {
  return value?.type === 'HomArray' || value?.type === 'Tuple'
    ? value.value
    : []
}
function str(value: Value) {
  return value?.type === 'String' ? value.value : ''
}

function projections(value: Value) {
  const values = value?.type === 'Projection' ? [value] : list(value)
  const parts = values.flatMap((v) =>
    v.type === 'Projection' ? [v.value] : []
  )
  if (!parts.length || parts.length !== values.length) return
  const first = parts[0]
  if (
    parts.some(
      (part) => JSON.stringify(part.frame) !== JSON.stringify(first.frame)
    )
  )
    return
  const loops: number[][] = []
  let index = 0
  for (const part of parts) {
    for (const loop of part.sectionLoops ?? [])
      loops.push(loop.map((n) => n + index))
    index += part.curves?.length ?? 0
  }
  return {
    ids: parts.map((p) => p.bodyId),
    loopsPerBody: parts.map((p) => p.sectionLoops?.length ?? 0),
    view: {
      ...first,
      curves: parts.every((p) => p.curves)
        ? parts.flatMap((p) => p.curves ?? [])
        : null,
      annotations: parts.every((p) => p.annotations)
        ? parts.flatMap((p) => p.annotations ?? [])
        : null,
      sectionLoops: parts.every((p) => p.sectionLoops) ? loops : null,
    },
  }
}

export const unitsPerMm = 2004 / 431.8
interface Box {
  x: number
  y: number
  w: number
  h: number
}
export interface GridCell extends Box {
  value: string
  style: string
  size: number
  caption: string
}
export interface Placement {
  name: string
  letter: string
  parent: ProjectionView
  cut: ProjectionView
  loopsPerBody: number[]
  x: number
  y: number
  gap: number
  scale: number
  headingY: number
  captionY: number
}
export interface Layout {
  fields: Record<string, string>
  views: Placement[]
  warnings: string[]
  cells: GridCell[]
  title?: Box
}

function num(value: Value) {
  return value?.type === 'Number' ? value.value : NaN
}
function lines(value: Value) {
  return str(value) || list(value).map(str).join('\n')
}

// Prefix sums give each track a single shared edge, even for spanning cells.
function edges(tracks: Value, start: number, length: number) {
  const values = list(tracks).map(num)
  const total = values.reduce((a, b) => a + b, 0)
  if (!values.length || values.some((v) => !(v > 0)) || !Number.isFinite(total))
    return
  const result = [start]
  for (const v of values)
    result.push(result[result.length - 1] + length * (v / total))
  return result
}

export function readLayout(value: Value): Layout | undefined {
  const layout = record(value)
  if (!layout.grid) return
  const fields: Record<string, string> = {}
  for (const [key, field] of Object.entries(record(layout.titleBlock)))
    fields[key] = lines(field)
  const views: Placement[] = []
  const warnings = new Set<string>()
  const cells: GridCell[] = []
  let title: Box | undefined

  function visit(grid: Value, box: Box) {
    const { columns, rows, cells: entries } = record(grid)
    const xs = edges(columns, box.x, box.w)
    const ys = edges(rows, box.y, box.h)
    if (!xs || !ys || !list(entries).length) {
      warnings.add(
        'Provide positive row and column weights and at least one cell per grid.'
      )
      return
    }
    const occupied: Box[] = []
    for (const entry of list(entries)) {
      const spec = record(entry)
      const col = num(spec.col) - 1,
        row = num(spec.row) - 1
      const end = col + num(spec.across),
        bottom = row + num(spec.down)
      if (
        ![col, row, end, bottom].every(Number.isInteger) ||
        col < 0 ||
        row < 0 ||
        end <= col ||
        bottom <= row ||
        end >= xs.length ||
        bottom >= ys.length
      ) {
        warnings.add(
          'Check cell spans and row and column numbers. They start at 1.'
        )
        continue
      }
      if (
        occupied.some(
          (b) => col < b.x + b.w && end > b.x && row < b.y + b.h && bottom > b.y
        )
      ) {
        warnings.add(
          'Cells overlap at column ' + (col + 1) + ', row ' + (row + 1) + '.'
        )
        continue
      }
      occupied.push({ x: col, y: row, w: end - col, h: bottom - row })
      const x = xs[col],
        y = ys[row],
        w = xs[end] - x,
        h = ys[bottom] - y
      const bounds = { x, y, w, h }
      const { content } = spec
      const style = str(spec.style)
      if (style === 'title') title = bounds
      if (record(content).cells) {
        visit(content, bounds)
        continue
      }
      const { view, projection, section } = record(content)
      cells.push({
        ...bounds,
        value: lines(content),
        caption: str(spec.caption),
        style,
        size: num(spec.size),
      })
      if (!view && !projection && !section) {
        if (content?.type !== 'String' && !list(content).length)
          warnings.add('A cell must contain text, a grid or a view pair.')
        continue
      }
      const { letter, cut } = record(section)
      const main = projections(projection)
      const child = projections(cut)
      const named = view?.type === 'NamedView' ? view.value : null
      const name =
        named && typeof named === 'object' && 'name' in named
          ? named.name
          : undefined
      const scale = num(spec.scale)
      const inset = num(spec.inset)
      if (
        typeof name !== 'string' ||
        !str(letter) ||
        !main ||
        !child ||
        main.ids.length !== child.ids.length ||
        main.ids.some((id, j) => id !== child.ids[j]) ||
        !(scale > 0) ||
        !(inset >= 0 && inset < 1)
      ) {
        warnings.add(
          'Check the named view, section and scale of cell ' +
            (col + 1) +
            ', ' +
            (row + 1) +
            '.'
        )
        continue
      }
      if (!main.view.curves || !child.view.curves || !child.view.sectionLoops)
        warnings.add('Waiting for engine projections')
      const reverse = spec.reverse?.type === 'Bool' && spec.reverse.value
      const center = y + h * (0.5 + 0.5 * inset)
      views.push({
        name,
        letter: str(letter),
        parent: main.view,
        cut: child.view,
        loopsPerBody: child.loopsPerBody,
        x: (x + w * (reverse ? 0.84 : 0.16)) / unitsPerMm,
        y: center / unitsPerMm,
        gap: (w * (reverse ? -0.45 : 0.45)) / unitsPerMm,
        scale,
        headingY: y + h * inset + 27 - center,
        captionY: y + h - 10 - center,
      })
    }
  }

  visit(layout.grid, { x: 49, y: 50, w: 1910, h: 1205 })
  return { fields, views, warnings: [...warnings], cells, title }
}
