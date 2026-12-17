import type { KclManager } from '@src/lang/KclManager'
import type { ModelingEditor } from '@src/lib/kcl/modeling/document'

export type ZookeeperHistoryEditor = Pick<
  ModelingEditor,
  | 'path'
  | 'code'
  | 'captureEditorHistoryState'
  | 'restoreEditorHistoryState'
  | 'addGlobalHistoryEvent'
  | 'addGlobalHistoryEventWithCodeChange'
  | 'deferFileReload'
>

export type ZookeeperFileEditEditor = Pick<
  ModelingEditor,
  | 'path'
  | 'code'
  | 'engineCommandManager'
  | 'hasUnsavedLocalChanges'
  | 'modelingState'
  | 'scheduleCurrentCodeExecution'
  | 'synchronizeCurrentEditorAfterDirectGlobalReplay'
  | 'updateCodeEditor'
  | 'zookeeperManagerMachineBulkManipulatingFileSystem'
>

/** Only the legacy project runtime boots from an executing editor's WASM instance. */
export type ZookeeperSessionEditor = ModelingEditor &
  Pick<KclManager, 'wasmInstancePromise'>
