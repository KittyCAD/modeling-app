import type { Node } from '@rust/kcl-lib/bindings/Node'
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
  for (const { name, value } of args) {
    if (name === null) {
      if (!call.unlabeled || call.unlabeled.type === 'PipeSubstitution') {
        return new Error('This call has no editable unlabeled argument.')
      }
      call.unlabeled = structuredClone(value)
    } else {
      const argument = call.arguments.find((arg) => arg.label?.name === name)
      if (!argument) return new Error(`This call has no ${name} argument.`)
      argument.arg = structuredClone(value)
    }
  }
  return { modifiedAst }
}
