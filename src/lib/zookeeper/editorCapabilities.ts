import type { KclManager } from '@src/lang/KclManager'

export type ZookeeperHistoryEditor = Pick<
  KclManager,
  | 'path'
  | 'code'
  | 'captureEditorHistoryState'
  | 'restoreEditorHistoryState'
  | 'addGlobalHistoryEvent'
  | 'addGlobalHistoryEventWithCodeChange'
  | 'zookeeperHistoryRecordingInProgress'
>

export type ZookeeperFileEditEditor = Pick<
  KclManager,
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

/** The session retains the editor's identity across prompt preparation and legacy edits. */
export type ZookeeperSessionEditor = ZookeeperHistoryEditor &
  ZookeeperFileEditEditor &
  Pick<
    KclManager,
    'ast' | 'artifactGraph' | 'codeSignal' | 'execState' | 'wasmInstancePromise'
  >
