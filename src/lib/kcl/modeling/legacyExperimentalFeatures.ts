import { isolateHistory } from '@codemirror/commands'
import type { WarningLevel } from '@rust/kcl-lib/bindings/WarningLevel'
import type { InteractionInputs } from '@src/lib/kcl/modeling/inputs'
import type { ModelingResults } from '@src/lib/kcl/execution/results'
import type { ModelingSource } from '@src/lib/kcl/modeling/source'
import { changeExperimentalFeatures } from '@src/lang/wasm'
import { isErr } from '@src/lib/trap'

/**
 * File annotations are document edits, including when there are no body statements.
 * Use the legacy editor's transaction/save path rather than the AST-update path,
 * which intentionally refuses to write programs with an empty body.
 */
export async function setLegacyExperimentalFeatures(
  manager: Pick<InteractionInputs, 'wasmInstancePromise'> &
    Pick<ModelingResults, 'code' | 'path'> & {
      source: Pick<ModelingSource, 'editorState' | 'updateCodeEditor'>
    },
  level: WarningLevel
): Promise<Error | undefined> {
  const before = manager.code
  const path = manager.path
  const view = manager.source.editorState
  const wasm = await manager.wasmInstancePromise
  if (
    view !== manager.source.editorState ||
    path !== manager.path ||
    before !== manager.code
  )
    return new Error(
      'The source changed before experimental features could be updated. Try again.'
    )
  if (view.readOnly) return new Error('The editor is read-only.')
  const next = changeExperimentalFeatures(before, level, wasm)
  if (isErr(next)) return next
  manager.source.updateCodeEditor(
    next,
    {
      shouldExecute: true,
      shouldWriteToDisk: true,
    },
    { annotations: [isolateHistory.of('full')] }
  )
  return undefined
}
