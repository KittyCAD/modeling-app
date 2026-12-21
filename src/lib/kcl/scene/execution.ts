/** Scene presentations observe execution without acquiring the editor's KCL manager. */
export enum SceneExecutionEvents {
  FileChanged = 'file-changed',
  FileRenamed = 'file-renamed',
  LongExecution = 'long-execution',
  ModelingResponse = 'modeling-response',
  ExecutionDone = 'execution-done',
}

export interface SceneExecutionDoneDetail {
  successful: boolean
  isInterrupted: boolean
  hasErrors: boolean
}
