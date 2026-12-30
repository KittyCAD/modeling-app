import type {
  SceneSummary,
  StudioRequest,
} from '@src/lib/playground/agentProtocol'
import type { ZooProposal } from '@src/lib/playground/zooTools'

export type GamePrompt = Extract<StudioRequest, { type: 'design' }>

export type ZooAgent = {
  current: () => boolean
  run: (
    prompt: GamePrompt,
    projectId: string,
    files: Record<string, string>,
    signal: AbortSignal,
    report: (status: string) => void
  ) => Promise<ZooProposal | Error>
}

export type ZooConnection = {
  agent?: ZooAgent
  openBilling: () => void
}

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
  readonly projectRoot?: string
  attach: (world: PlaygroundWorld) => () => void
  isCurrent?: () => boolean
  /** Called by the approval UI with the original request. Returns submission status only. */
  requestKcl?: (task: KclTask, request: string) => Promise<string>
}
