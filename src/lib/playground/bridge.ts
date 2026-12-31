import type {
  PlayExample,
  SceneSummary,
  StudioRequest,
} from '@src/lib/playground/agentProtocol'
import type { BenchGeometry } from '@src/lib/playground/workshopProject'
import type { ZooProposal } from '@src/lib/playground/zooTools'

export type GamePrompt = Extract<StudioRequest, { type: 'design' }> & {
  playerView?: string
}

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

export type WorkshopRender =
  | { state: 'loading' }
  | { state: 'ready'; geometry: BenchGeometry }
  | { state: 'error'; message: string }

export type WorkshopProject = {
  title: string
  file: string
  keyboard: boolean
  watch: (report: (render: WorkshopRender) => void) => () => void
  open: () => Promise<Error | undefined>
}

export type WorkshopProjects = {
  load: (station?: string) => Promise<WorkshopProject | undefined>
  choose: (station?: string) => Promise<WorkshopProject | Error | undefined>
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
  attach: (
    world: PlaygroundWorld,
    returnToWorkshop?: (station?: string) => void
  ) => () => void
  isCurrent?: () => boolean
  openExample?: (example: PlayExample) => Promise<Error | undefined>
  /** Called by the approval UI with the original request. Returns submission status only. */
  requestKcl?: (task: KclTask, request: string) => Promise<string>
}
