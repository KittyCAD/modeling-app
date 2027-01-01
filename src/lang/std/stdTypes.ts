import type { Node } from '@rust/kcl-lib/bindings/Node'

import type { PathToNode, Program } from '@src/lang/wasm'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'

export interface AddTagInfo {
  node: Node<Program>
  pathToNode: PathToNode
  wasmInstance: ModuleType
}
