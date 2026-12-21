import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type { ModelingEditor } from '@src/lib/kcl/modeling/document'

import type { EditorState } from '@codemirror/state'
import type { TransactionSpecNoChanges } from '@src/editor/HistoryView'
export interface ZookeeperHistoryEditor {
  readonly path: string
  readonly code: string
  captureEditorHistoryState(): EditorState
  restoreEditorHistoryState(state: EditorState): void
  addGlobalHistoryEvent(spec: TransactionSpecNoChanges): void
  addGlobalHistoryEventWithCodeChange(
    spec: TransactionSpecNoChanges,
    code: string,
    previousCode?: string
  ): void
  deferFileReload(reason: 'history'): () => void
}
export interface ZookeeperFileEditEditor {
  readonly path: string
  readonly code: string
  hasUnsavedLocalChanges(): boolean
  clearModelSelection(): void
  refreshAfterEdit(): 'exited-sketch' | 'scheduled'
  applyProjectCode(code: string, history: 'grouped' | 'reset'): void
  deferFileReload(reason: 'project-write'): () => void
}
/** Only the legacy project runtime boots from an executing editor's WASM instance. */
export type ZookeeperSessionEditor = ModelingEditor & {
  readonly wasmInstancePromise: Promise<ModuleType>
}
