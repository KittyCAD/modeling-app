/** Scene presentations observe execution without acquiring the editor's KCL manager. */
export enum SceneExecutionEvents {
  FileChanged = 'file-changed',
  FileRenamed = 'file-renamed',
  LongExecution = 'long-execution',
  ExecutionDone = 'execution-done',
}

export interface SceneExecutionDoneDetail {
  successful: boolean
  isInterrupted: boolean
  hasErrors: boolean
  /** The scene runtime publishes completion without changing its executing signal. */
  machineOwned?: true
}
