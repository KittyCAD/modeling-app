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
  if (!parts.length || parts.length !== values.length) {
    return
  }
  const first = parts[0]
  if (
    parts.some(
      (part) => JSON.stringify(part.frame) !== JSON.stringify(first.frame)
    )
  ) {
    return
  }
  const loops: number[][] = []
  let index = 0
  for (const part of parts) {
    for (const loop of part.sectionLoops ?? []) {
      loops.push(loop.map((n) => n + index))
    }
    index += part.curves?.length ?? 0
  }
  return {
    ids: parts.map((p) => p.bodyId),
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

export interface Placement {
  name: string
  letter: string
  parent: ProjectionView
  cut: ProjectionView
  x: number
  y: number
  gap: number
  scale: number
}
export interface Layout {
  fields: Record<string, string>
  views: Placement[]
  warnings: string[]
  dividers: number[][]
}

// The companion record belongs to a single sheet. Read evaluated KCL so the
// assembly, its named view and its section can all live in another module.
export function readLayout(value: Value): Layout | undefined {
  const layout = record(value)
  if (!layout.titleBlock && !layout.views) {
    return
  }
  const fields: Record<string, string> = {}
  for (const [key, field] of Object.entries(record(layout.titleBlock))) {
    fields[key] = str(field) || list(field).map(str).join('\n')
  }
  const views: Placement[] = []
  const warnings: string[] = []
  for (const [i, placement] of list(layout.views).entries()) {
    const { pair, at, gap, scale } = record(placement)
    const { view, projection, section } = record(pair)
    const { letter, cut } = record(section)
    const main = projections(projection)
    const child = projections(cut)
    const [x, y] = list(at)
    const named = view?.type === 'NamedView' ? view.value : null
    const name =
      named && typeof named === 'object' && 'name' in named
        ? named.name
        : undefined
    if (
      typeof name !== 'string' ||
      !str(letter) ||
      !main ||
      !child ||
      main.ids.length !== child.ids.length ||
      main.ids.some((id, j) => id !== child.ids[j]) ||
      x?.type !== 'Number' ||
      y?.type !== 'Number' ||
      scale?.type !== 'Number' ||
      !(scale.value > 0) ||
      gap?.type !== 'Number'
    ) {
      warnings.push(
        `Check the named view, section and placement for pair ${i + 1}`
      )
      continue
    }
    if (!main.view.curves || !child.view.curves || !child.view.sectionLoops) {
      if (!warnings.includes('Waiting for engine projections')) {
        warnings.push('Waiting for engine projections')
      }
    }
    views.push({
      name,
      letter: str(letter),
      parent: main.view,
      cut: child.view,
      x: x.value,
      y: y.value,
      gap: gap.value,
      scale: scale.value,
    })
  }
  const dividers = list(layout.dividers)
    .map((row) =>
      list(row).flatMap((n) => (n.type === 'Number' ? [n.value] : []))
    )
    .filter((values) => values.length === 4)
  return { fields, views, warnings, dividers }
}
