import * as S from 'effect/Schema'
import type { KclValueView } from '@rust/kcl-lib/bindings/KclValueView'
import type { Expr } from '@rust/kcl-lib/bindings/Expr'
import { parse, resultIsOk, type ExecState } from '@src/lang/wasm'
import { filterArtifacts } from '@src/lang/std/artifactGraph'
import { toUtf16 } from '@src/lang/errors'
import { getDrawingSheets, readSheetLength } from '@src/lib/kcl/drawings/sheets'
import { evaluateVariables } from '@src/lib/kcl/execution/runtime'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { baseUnitToMm, isRecord } from '@src/lib/utils'
import fsZds from '@src/lib/fs-zds'

export type Sources = Record<string, string>
const point = S.Tuple(S.Finite, S.Finite)
export type Point = typeof point.Type
const radius = S.Finite.pipe(S.nonNegative())
const profile = S.Array(S.Tuple(radius, S.Finite)).pipe(S.itemsCount(8))
const table = S.Struct({ at: point, width: S.Positive })
const border = S.Struct({
  titleBlock: S.extend(
    table,
    S.Struct({
      rows: S.NonEmptyArray(
        S.Struct({
          height: S.Positive,
          cells: S.NonEmptyArray(
            S.Struct({
              width: S.Positive,
              label: S.String,
              value: S.String,
            })
          ),
        })
      ),
    })
  ),
  revisions: S.extend(
    table,
    S.Struct({
      height: S.Positive,
      columns: S.NonEmptyArray(S.String),
      widths: S.NonEmptyArray(S.Positive),
      entries: S.Array(S.Array(S.String)),
    })
  ),
  dividers: S.Array(S.Tuple(S.Finite, S.Finite, S.Finite, S.Finite)),
})
const placements = S.NonEmptyArray(
  S.Struct({
    endAt: point,
    cutAt: point,
    titleOffset: point,
    captionOffset: point,
    scale: S.Positive,
    pair: S.Struct({
      parent: S.String,
      section: S.Struct({
        view: S.String,
        depth: S.Finite.pipe(S.between(1, 99)),
        hatch: S.Boolean,
        annotations: S.Boolean,
      }),
      parts: S.NonEmptyArray(
        S.Struct({
          body: S.Struct({
            profile,
            faces: S.Array(
              S.Struct({ id: S.String, start: point, end: point })
            ),
          }),
        })
      ),
    }),
  })
).pipe(S.maxItems(16))

function unpack(value?: KclValueView): unknown {
  if (!value) return
  if (value.type === 'Object')
    return Object.fromEntries(
      Object.entries(value.value).map(([k, v]) => [k, unpack(v)])
    )
  if (value.type === 'Tuple' || value.type === 'HomArray')
    return value.value.map(unpack)
  if (value.type === 'NamedView' && isRecord(value.value))
    return value.value.artifactId
  if (value.type === 'Solid') {
    const { sketch, value: surfaces } = value.value
    if (
      sketch.creatorType !== 'sketch' ||
      sketch.paths.some((p) => p.type !== 'ToPoint' || p.units !== 'mm')
    )
      return
    const paths = new Map(sketch.paths.map((path) => [path.__geoMeta.id, path]))
    return {
      profile: sketch.paths.map((path) => path.from),
      faces: surfaces.map((surface) => {
        const path = paths.get(surface.id)
        return path && { id: surface.faceId, start: path.from, end: path.to }
      }),
    }
  }
  if (value.type === 'Number') {
    const length = readSheetLength({ n: value.value, ty: value.ty })
    return length ? length.value * baseUnitToMm(length.unit) : value.value
  }
  if (value.type === 'Bool' || value.type === 'String') return value.value
}

type Output = Pick<ExecState, 'variables' | 'artifactGraph' | 'filenames'>
export function readSheet({ variables, artifactGraph, filenames }: Output) {
  const sheet = getDrawingSheets(variables).find((s) => s.name === 'sheet')
  if (!sheet || variables.layout?.type !== 'Object')
    return new Error('Declare sheet and layout in main.kcl.')
  const width = Number(
    (sheet.width.value * baseUnitToMm(sheet.width.unit)).toFixed(6)
  )
  const height = Number(
    (sheet.height.value * baseUnitToMm(sheet.height.unit)).toFixed(6)
  )
  const frame = S.decodeUnknownSync(border)({
    titleBlock: unpack(variables.titleBlock),
    revisions: unpack(variables.revisions),
    dividers: unpack(variables.dividers),
  })
  const { columns, widths, entries } = frame.revisions
  if (
    widths.length !== columns.length ||
    entries.some((row) => row.length !== columns.length)
  )
    return new Error(
      'Give every revision column a width and a value in each row.'
    )
  const list = S.decodeUnknownSync(placements)(
    unpack(variables.layout.value.views)
  )
  const annotations = filterArtifacts(
    { types: ['gdtAnnotation'], predicate: (a) => !a.consumed },
    artifactGraph
  )
  const pairs: Pair[] = []
  for (const {
    pair,
    endAt,
    cutAt,
    titleOffset,
    captionOffset,
    scale,
  } of list) {
    const parent = artifactGraph.get(pair.parent)
    const child = artifactGraph.get(pair.section.view)
    if (
      parent?.type !== 'namedView' ||
      child?.type !== 'namedView' ||
      parent.camera.look.type !== 'oriented' ||
      parent.camera.look.orientation !== 'front' ||
      child.camera.look.type !== 'oriented' ||
      !['left', 'right'].includes(child.camera.look.orientation) ||
      parent.camera.projection !== 'orthographic' ||
      child.camera.projection !== 'orthographic'
    )
      return new Error(
        'Use an orthographic Front parent and a Left or Right section.'
      )
    const file = filenames[parent.declaringModuleId]
    if (file?.type !== 'Local')
      return new Error('Import the named view pair from an assembly module.')
    const direction =
      child.camera.look.orientation === 'left' ? 'Left' : 'Right'
    const labels: Label[] = []
    // The feature control targets an evaluated face. Its generating sketch segment
    // locates the same face on the synthetic lathe, even for imported functions.
    const faces = new Map(
      pair.parts.flatMap(({ body }) =>
        body.faces.map((face) => [face.id, face] as const)
      )
    )
    for (const { id, definition } of annotations.values()) {
      if (!definition) continue
      const visible =
        child.baseline === 'show'
          ? !child.hideIds.includes(id)
          : child.showIds.includes(id)
      const { plane, offset, kind, fontScale } = definition
      if (!visible || Math.abs(plane.zAxis.x) < 0.05) continue
      if (kind.type !== 'featureControl' || kind.target.type !== 'entity')
        continue
      const face = faces.get(kind.target.id)
      if (!face) continue
      const flat = kind.controlFrame
      if (flat && flat.characteristic !== 'flatness')
        return new Error('Only flatness frames are supported in this sample.')
      const text = flat ? flat.tolerance.toFixed(kind.precision) : kind.prefix
      if (!text) return new Error('Empty tool number in ' + parent.name)
      const { start: a, end: b } = face
      const dy = plane.xAxis.y * offset[0] + plane.yAxis.y * offset[1]
      const dz = plane.xAxis.z * offset[0] + plane.yAxis.z * offset[1]
      labels.push({
        index: labels.length,
        text,
        flat: !!flat,
        size: fontScale * 8,
        radius: (a[0] + b[0]) / 2,
        z: (a[1] + b[1]) / 2,
        dy,
        dz,
      })
    }
    pairs.push({
      file: fsZds.basename(file.value),
      name: parent.name,
      letter: child.name,
      direction,
      endAt,
      cutAt,
      titleOffset,
      captionOffset,
      scale,
      depth: pair.section.depth,
      hatch: pair.section.hatch,
      annotations: pair.section.annotations,
      profiles: pair.parts.map((part) => part.body.profile),
      labels,
    })
  }
  return { sheet, width, height, ...frame, pairs }
}

export interface Label {
  index: number
  text: string
  flat: boolean
  size: number
  radius: number
  z: number
  dy: number
  dz: number
}
export interface Pair {
  file: string
  name: string
  letter: string
  direction: 'Right' | 'Left'
  endAt: Point
  cutAt: Point
  titleOffset: Point
  captionOffset: Point
  scale: number
  depth: number
  hatch: boolean
  annotations: boolean
  profiles: readonly (readonly Point[])[]
  labels: Label[]
}
export type Drawing = Exclude<ReturnType<typeof readSheet>, Error>

export function modelSnapshot(files: Sources) {
  const encoder = new TextEncoder()
  const src = '/main.kcl'
  return {
    src,
    files: new Map(
      Object.entries(files).map(([name, source]) => [
        '/' + name,
        encoder.encode(source),
      ])
    ),
  }
}

export async function evaluateSheet(
  files: Sources,
  wasm: Promise<ModuleType>,
  settings: object,
  signal: AbortSignal
) {
  const result = await evaluateVariables(
    modelSnapshot(files),
    wasm,
    settings,
    signal
  )
  signal.throwIfAborted()
  if (result instanceof Error) return result
  try {
    return readSheet(result)
  } catch (e) {
    return new Error('Check the sheet records in KCL. ' + String(e).slice(-200))
  }
}

export type Edit =
  | { field: 'endAt' | 'cutAt'; at: Point }
  | { field: 'depth' | 'scale'; value: number }
  | { field: 'hatch' | 'annotations'; value: boolean }
function property(expr: Expr | undefined, name: string) {
  return expr?.type === 'ObjectExpression'
    ? expr.properties.find((p) => p.key.name === name)?.value
    : undefined
}

// Only replace literals at known AST locations. A calculated value belongs to the code editor.
export function editSheet(
  files: Sources,
  wasm: ModuleType,
  index: number,
  pair: Pair,
  edit: Edit
) {
  const placement =
    edit.field === 'cutAt' || edit.field === 'endAt' || edit.field === 'scale'
  const file = placement ? 'main.kcl' : pair.file
  const source = files[file]
  const ast = parse(source, wasm)
  if (ast instanceof Error || !resultIsOk(ast))
    return new Error('Check ' + file + ' first.')
  const declarations = new Map<string, Expr>()
  for (const item of ast.program.body)
    if (item.type === 'VariableDeclaration')
      declarations.set(item.declaration.id.name, item.declaration.init)
  const layout = declarations.get('layout')
  const views =
    layout?.type === 'CallExpressionKw'
      ? layout.arguments.find((a) => a.label?.name === 'views')?.arg
      : undefined
  const owner = placement
    ? views?.type === 'ArrayExpression'
      ? views.elements[index]
      : undefined
    : property(declarations.get(file.replace(/\.kcl$/, '')), 'section')
  const node = property(owner, edit.field)
  const computed = new Error(
    'Edit ' + edit.field + ' in ' + file + ' to preserve its expression.'
  )
  if (!node) return computed
  let next = source
  const replace = (expr: Expr, text: string) => {
    next =
      next.slice(0, toUtf16(expr.start, source)) +
      text +
      next.slice(toUtf16(expr.end, source))
  }
  if ('at' in edit) {
    if (node.type !== 'ArrayExpression' || node.elements.length !== 2)
      return computed
    for (const i of [1, 0]) {
      const expr = node.elements[i]
      if (expr.type !== 'Literal' || !/^\d+(\.\d+)?(mm)?$/.test(expr.raw))
        return computed
      replace(expr, Number(edit.at[i].toFixed(2)) + 'mm')
    }
  } else {
    if (node.type !== 'Literal') return computed
    replace(node, String(edit.value))
  }
  return { ...files, [file]: next }
}
