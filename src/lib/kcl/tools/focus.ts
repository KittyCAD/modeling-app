import { EditorSelection } from '@codemirror/state'
import type { Node } from '@rust/kcl-lib/bindings/Node'
import { getNodeFromPath } from '@src/lang/queryAst'
import { topLevelRange } from '@src/lang/util'
import type { PathToNode, Program } from '@src/lang/wasm'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type { Selections } from '@src/machines/modelingSharedTypes'

/** Resolve paths after printing and reparsing. Offsets on newly inserted AST nodes are placeholders. */
export function codemodSelections(
  program: Node<Program>,
  paths: PathToNode[],
  wasm: ModuleType
): Selections | Error | undefined {
  const selections: Selections = { graphSelections: [], otherSelections: [] }
  for (const path of paths) {
    const match = getNodeFromPath<{ start: number; end: number }>(
      program,
      path,
      wasm
    )
    if (match instanceof Error) return match
    const { start, end } = match.node
    if (!Number.isFinite(start) || !end) return undefined
    selections.graphSelections.push({
      codeRef: { range: topLevelRange(start, end), pathToNode: path },
    })
  }
  return selections
}

/** Keep the cursor at the final selected expression, including for multi-body edits. */
export function codeSelection(selections: Selections, length: number) {
  const last = selections.graphSelections.at(-1)?.codeRef?.range
  if (!last) return EditorSelection.single(length)
  const ranges = selections.graphSelections.flatMap(({ codeRef }) => {
    if (!codeRef?.range) return []
    const [from, to] = codeRef.range
    return [EditorSelection.range(from, Math.min(to, length || to))]
  })
  ranges.push(EditorSelection.cursor(Math.min(last[1], length || last[1])))
  return EditorSelection.create(ranges, ranges.length - 1)
}
