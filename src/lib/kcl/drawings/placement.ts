import { ChangeSet, Text } from '@codemirror/state'
import { documentChanges } from '@src/lib/editors/changes'
import { isolateHistory } from '@codemirror/commands'
import type { Expr } from '@rust/kcl-lib/bindings/Expr'
import type { KclValueView } from '@rust/kcl-lib/bindings/KclValueView'
import type { Program } from '@rust/kcl-lib/bindings/Program'
import { toUtf16 } from '@src/lang/errors'
import type { ExecState } from '@src/lang/wasm'
import type { Editor } from '@src/lib/editors/registry/contract'
import { directions } from '@src/lib/kcl/drawings/mesh/project'
import {
  newView,
  type Paper,
  type View,
} from '@src/lib/kcl/drawings/mesh/views'
import { readSheetLength } from '@src/lib/kcl/drawings/sheets'
import { isErr } from '@src/lib/trap'
import { baseUnitToMm } from '@src/lib/utils'

export interface DrawingDocument {
  source: string
  program: Program
  variables: ExecState['variables']
}

type Call = Extract<Expr, { type: 'CallExpressionKw' }>
type Change = { from: number; to: number; insert: string }

function drawingCall(expr: Expr | undefined, name: string): expr is Call {
  return (
    expr?.type === 'CallExpressionKw' &&
    expr.callee.path.length === 1 &&
    expr.callee.path[0].name === 'drawing' &&
    expr.callee.name.name === name
  )
}

function argument(call: Call, name: string) {
  return call.arguments.find(({ label }) => label?.name === name)?.arg
}

function array(value: KclValueView | undefined) {
  return value?.type === 'HomArray' || value?.type === 'Tuple'
    ? value.value
    : undefined
}

function length(value: KclValueView | undefined) {
  if (value?.type !== 'Number') return
  const size = readSheetLength({ n: value.value, ty: value.ty })
  if (size && Number.isFinite(size.value)) return size
}

function placement(value: KclValueView, index: number, paper: Paper) {
  if (value.type !== 'Object') return
  const { projection, at, scale, section } = value.value
  const direction = directions.find(
    (d) => projection?.type === 'Enum' && projection.variant === d
  )
  const point = array(at)
  const x = length(point?.[0])
  const y = length(point?.[1])
  if (
    !direction ||
    !x ||
    !y ||
    scale?.type !== 'Number' ||
    !Number.isFinite(scale.value) ||
    scale.value < 0 ||
    section?.type !== 'Number' ||
    !(section.value >= 0 && section.value <= 99)
  )
    return
  const view: View = {
    ...newView(index, direction),
    x: (x.value * baseUnitToMm(x.unit)) / paper.width,
    y: (y.value * baseUnitToMm(y.unit)) / paper.height,
    scale: scale.value || null,
    cut: section.value || null,
  }
  return { view, x, y }
}

/** Evaluated values own geometry. Only the matching source AST supplies editable spans. */
export function sheetLayout(doc: DrawingDocument, name: string, paper: Paper) {
  const declarations = new Map<string, Expr>()
  for (const item of doc.program.body) {
    if (item.type === 'VariableDeclaration')
      declarations.set(item.declaration.id.name, item.declaration.init)
  }
  const resolve = (expr: Expr | undefined) =>
    expr?.type === 'Name' && !expr.path.length
      ? declarations.get(expr.name.name)
      : expr
  const entries = []
  let list: Expr | undefined
  let found = false
  for (const [id, call] of declarations) {
    if (
      !drawingCall(call, 'sheetLayout') ||
      call.unlabeled?.type !== 'Name' ||
      call.unlabeled.name.name !== name
    )
      continue
    if (found) return new Error('Use one drawing::sheetLayout per sheet.')
    found = true
    const layout = doc.variables[id]
    const values =
      layout?.type === 'Object' ? array(layout.value.views) : undefined
    if (!values?.length)
      return new Error('Add a placement to ' + id + ' in KCL.')
    list = resolve(argument(call, 'views'))
    for (const [index, value] of values.entries()) {
      const entry = placement(value, index, paper)
      if (!entry)
        return new Error(
          'Check view ' +
            (index + 1) +
            ' in ' +
            id +
            '. Use a nonnegative scale and section depth from 0 to 99.'
        )
      const node =
        list?.type === 'ArrayExpression' ? list.elements[index] : undefined
      entries.push({ ...entry, call: resolve(node) })
    }
  }
  return { doc, name, paper, list, entries, found, written: doc.source }
}

export type SheetLayout = Exclude<ReturnType<typeof sheetLayout>, Error>

function mm(value: number) {
  return Number(value.toFixed(2))
}

function printPlacement(view: View, paper: Paper) {
  const args = [
    'view::Orientation::' + view.direction,
    'at = [' +
      mm(view.x * paper.width) +
      'mm, ' +
      mm(view.y * paper.height) +
      'mm]',
  ]
  if (view.scale !== null) args.push('scale = ' + view.scale)
  if (view.cut !== null) args.push('section = ' + view.cut)
  return 'drawing::place(' + args.join(', ') + ')'
}

function literal(expr: Expr) {
  return (
    expr.type === 'Literal' ||
    (expr.type === 'UnaryExpression' && expr.argument.type === 'Literal')
  )
}

function changesForViews(layout: SheetLayout, next: View[]): Change[] | Error {
  const { doc, name, paper, entries, list, found } = layout
  const { source } = doc
  const changes: Change[] = []
  const offset = (byte: number) => toUtf16(byte, source)
  const replace = (node: Expr, insert: string) =>
    changes.push({ from: offset(node.start), to: offset(node.end), insert })
  const insertAt = (from: number, insert: string) =>
    changes.push({ from, to: from, insert })
  const computed = new Error(
    'This placement uses a KCL expression. Edit it in Code to keep the formula.'
  )
  if (!found) {
    const base = name + 'Layout'
    let id = base
    for (let i = 2; id in doc.variables; i++) id = base + i
    const lines = next.map((v) => '  ' + printPlacement(v, paper) + ',')
    insertAt(
      source.length,
      (source.endsWith('\n') ? '\n' : '\n\n') +
        id +
        ' = drawing::sheetLayout(' +
        name +
        ', views = [\n' +
        lines.join('\n') +
        '\n])\n'
    )
    return changes
  }
  if (
    list?.type !== 'ArrayExpression' ||
    list.elements.length !== entries.length
  )
    return computed
  for (const [index, entry] of entries.entries()) {
    const { call, view } = entry
    const updated = next.find((v) => v.id === index)
    if (!updated) {
      const element = list.elements[index]
      const end = offset(element.end)
      const following = /^\s*,/.exec(source.slice(end))
      const start = offset(element.start)
      const line = source.lastIndexOf('\n', start - 1) + 1
      const from = source.slice(line, start).trim() ? start : line
      const to = end + (following?.[0].length ?? 0)
      changes.push({
        from,
        to: source[to] === '\n' && from === line ? to + 1 : to,
        insert: '',
      })
      continue
    }
    const moved = view.x !== updated.x || view.y !== updated.y
    if (
      !moved &&
      view.direction === updated.direction &&
      view.scale === updated.scale &&
      view.cut === updated.cut
    )
      continue
    if (!drawingCall(call, 'place')) return computed
    if (entries.some((other) => other !== entry && other.call === call))
      return new Error(
        'This placement appears twice. Edit its shared definition in Code.'
      )
    if (moved) {
      const at = argument(call, 'at')
      if (at?.type !== 'ArrayExpression' || at.elements.length !== 2)
        return computed
      for (const axis of ['x', 'y'] as const) {
        if (view[axis] === updated[axis]) continue
        const arg = at.elements[axis === 'x' ? 0 : 1]
        if (!literal(arg)) return computed
        const size = axis === 'x' ? paper.width : paper.height
        const value = mm(updated[axis] * size) / baseUnitToMm(entry[axis].unit)
        const suffix =
          source
            .slice(offset(arg.start), offset(arg.end))
            .match(/[a-z]+$/i)?.[0] ?? ''
        replace(arg, Number(value.toFixed(7)) + suffix)
      }
    }
    if (view.direction !== updated.direction) {
      if (
        call.unlabeled?.type !== 'Name' ||
        call.unlabeled.path.at(-1)?.name !== 'Orientation'
      )
        return computed
      replace(call.unlabeled, 'view::Orientation::' + updated.direction)
    }
    const missing: string[] = []
    for (const field of ['scale', 'cut'] as const) {
      if (view[field] === updated[field]) continue
      const label = field === 'cut' ? 'section' : field
      const arg = argument(call, label)
      const value = String(updated[field] ?? 0)
      if (!arg) missing.push(label + ' = ' + value)
      else if (literal(arg)) replace(arg, value)
      else return computed
    }
    if (missing.length) {
      const last = call.arguments.at(-1)
      if (!last) return computed
      insertAt(offset(last.arg.end), ', ' + missing.join(', '))
    }
  }
  const added = next.filter((v) => v.id >= entries.length)
  if (added.length) {
    const last = list.elements.findLast((_, index) =>
      next.some((view) => view.id === index)
    )
    const printed = added.map((v) => printPlacement(v, paper)).join(',\n  ')
    if (last) insertAt(offset(last.end), ',\n  ' + printed)
    else insertAt(offset(list.start) + 1, '\n  ' + printed + ',\n')
  }
  return changes
}

export function writeLayout(
  editor: Pick<Editor, 'contents' | 'dispatch' | 'readOnly' | 'state'>,
  layout: SheetLayout,
  views: View[]
) {
  if (editor.readOnly.peek()) return new Error('This KCL file is read-only.')
  if (editor.contents.peek() !== layout.written)
    return new Error(
      'The KCL has changed. Wait for the drawing to render and try again.'
    )
  const changes = changesForViews(layout, views)
  if (isErr(changes)) return changes
  // A second drag can finish before the first render. Reapply all pending
  // placements to the original AST, then dispatch only the new differences.
  const source = layout.doc.source
  const original = Text.of(source.split('\n'))
  const update = ChangeSet.of(changes, original.length)
  const target = update.apply(original).toString()
  if (target === layout.written) return
  const delta =
    layout.written === source
      ? update
      : documentChanges(editor.state.doc, target)
  editor.dispatch({ changes: delta, annotations: isolateHistory.of('full') })
  layout.written = target
}
