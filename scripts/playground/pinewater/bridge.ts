import type { SceneSummary } from './agentProtocol'

export type PlaygroundWorld = {
  inspect: () => SceneSummary
  execute: (text: string) => Promise<string>
}

export type KclTask = 'generate' | 'import' | 'export'

export const operations: Record<KclTask, string> = {
  generate: 'Generate KCL',
  import: 'Import KCL',
  export: 'Export KCL',
}

export function kclPrompt(task: KclTask, request: string) {
  return (
    operations[task] +
    ' in this project for Zoo Playground. Limit the work to this CAD operation. Leave gameplay unchanged.\n\n' +
    request
  )
}

/** The standalone player runs the same scene without an editor connection. */
export type PlaygroundBridge = {
  readonly projectId: string
  attach: (world: PlaygroundWorld) => () => void
  isCurrent?: () => boolean
  /** Called by the approval UI with the original request. Returns submission status only. */
  requestKcl?: (task: KclTask, request: string) => Promise<string>
}
