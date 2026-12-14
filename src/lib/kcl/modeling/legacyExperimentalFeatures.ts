import { isolateHistory } from '@codemirror/commands'
import type { WarningLevel } from '@rust/kcl-lib/bindings/WarningLevel'
import type { KclManager } from '@src/lang/KclManager'
import { changeExperimentalFeatures } from '@src/lang/wasm'
import { isErr } from '@src/lib/trap'

/**
 * File annotations are document edits, including when there are no body statements.
 * Use the legacy editor's transaction/save path rather than the AST-update path,
 * which intentionally refuses to write programs with an empty body.
 */
export async function setLegacyExperimentalFeatures(
  manager: Pick<
    KclManager,
    'code' | 'path' | 'editorView' | 'wasmInstancePromise' | 'updateCodeEditor'
  >,
  level: WarningLevel
): Promise<Error | undefined> {
  const before = manager.code
  const path = manager.path
  const view = manager.editorView
  const wasm = await manager.wasmInstancePromise
  if (
    view !== manager.editorView ||
    path !== manager.path ||
    before !== manager.code
  )
    return new Error(
      'The source changed before experimental features could be updated. Try again.'
    )
  if (view.state.readOnly) return new Error('The editor is read-only.')
  const next = changeExperimentalFeatures(before, level, wasm)
  if (isErr(next)) return next
  manager.updateCodeEditor(
    next,
    {
      shouldExecute: true,
      shouldWriteToDisk: true,
      shouldResetCamera: false,
    },
    { annotations: [isolateHistory.of('full')] }
  )
  return undefined
}
