import type { Node } from '@rust/kcl-lib/bindings/Node'
import { createIdentifier, createLabeledArg } from '@src/lang/create'
import { getNodeFromPath } from '@src/lang/queryAst'
import type {
  CallExpressionKw,
  Expr,
  PathToNode,
  Program,
} from '@src/lang/wasm'
import { isErr } from '@src/lib/trap'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'

export interface FunctionCallArgumentEdit {
  name: string | null
  start: number
  value: Expr
}

export function editFunctionCall({
  ast,
  nodeToEdit,
  arguments: args,
  wasmInstance,
}: {
  ast: Node<Program>
  nodeToEdit: PathToNode
  arguments: FunctionCallArgumentEdit[]
  wasmInstance: ModuleType
}): Error | { modifiedAst: Node<Program> } {
  const modifiedAst = structuredClone(ast)
  const result = getNodeFromPath<Node<CallExpressionKw>>(
    modifiedAst,
    nodeToEdit,
    wasmInstance,
    'CallExpressionKw'
  )
  if (isErr(result)) return result
  const call = result.node
  const input = call.unlabeled
  const byStart = new Map(call.arguments.map((arg) => [arg.arg.start, arg]))
  for (const { name, start, value } of args) {
    const argument = byStart.get(start)
    if (argument) {
      if (name !== null) argument.label ??= createIdentifier(name)
      argument.arg = structuredClone(value)
      continue
    }
    if (input?.start !== start || input.type === 'PipeSubstitution') {
      return new Error('This call has no matching editable argument.')
    }
    if (name === null) {
      call.unlabeled = structuredClone(value)
      continue
    }
    call.unlabeled = null
    call.arguments.unshift(createLabeledArg(name, structuredClone(value)))
    const meta = call.nonCodeMeta
    if (meta) {
      meta.nonCodeNodes = Object.fromEntries(
        Object.entries(meta.nonCodeNodes).map(([index, nodes]) => [
          Number(index) + 1,
          nodes,
        ])
      )
    }
  }
  return { modifiedAst }
}
