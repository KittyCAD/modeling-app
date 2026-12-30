import type { ReadonlySignal } from '@preact/signals-core'
import type {
  ApplicationAutomation,
  ClientCommandDefinition,
  ClientCommandGroup,
  ClientCommandError,
  ClientCommandTransport,
} from '@src/lib/zookeeper/clientCommands'
import type { EditorAreaGroup } from '@src/lib/editors/registry/contract'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import type { createProjectConnections } from '@src/lib/zookeeper/registry/projectConnections'
import type { ProjectAddress } from '@src/lib/projectSession/address'
import type { ZookeeperSessionController } from '@src/lib/zookeeper/registry/controller'
import type { ZookeeperSessionEditor } from '@src/lib/zookeeper/editorCapabilities'
import type { HomeProjectEntry } from '@src/registry/contracts/homeProjects'
import type { ProjectConversationSummary } from '@src/lib/zookeeper/registry/projectConversations'
import type { ReasoningModes } from '@src/lib/zookeeper/reasoningModes'
import { contract, Facet, service } from 'plankton'

export const ZOOKEEPER_PROJECT_DRAWER = 'zookeeper.projectDrawer'

export function conversationKey(projectPath: string, conversationId?: string) {
  return JSON.stringify([projectPath, conversationId])
}

export type ConversationAction =
  | { type: 'prompt'; prompt: string }
  | { type: 'resume' }

export interface PreparingQuickPrompt {
  token: symbol
  summary: string | undefined
}

export interface ZookeeperHomeService {
  readonly reasoningModes?: ReadonlySignal<ReasoningModes | undefined>
  readonly history?: {
    /** Keep saved chat discovery running while at least one history view is visible. */
    observeProjects(): () => void
    discovering: ReadonlySignal<boolean>
    hasMore: ReadonlySignal<boolean>
    loading: ReadonlySignal<boolean>
    loadMore(): Promise<Error | undefined>
  }
  conversationsFor(
    project: HomeProjectEntry
  ): readonly ProjectConversationSummary[]
  cancelConversation(
    project: HomeProjectEntry,
    conversationId: string
  ): Error | undefined
  runConversationAction(
    project: HomeProjectEntry,
    conversationId: string,
    getEditor: () => ZookeeperSessionEditor,
    action: ConversationAction
  ): Promise<Error | undefined>
  selectConversation(projectPath: string, conversationId?: string): void
  setPaneOpen(open: boolean): void
}

export const zookeeperHomeContract = contract({
  zookeeperHomeService: service<ZookeeperHomeService>('zookeeper.home'),
})

export const { zookeeperHomeService } = zookeeperHomeContract

export const projectConnectionsService = service<
  ReturnType<typeof createProjectConnections>
>('zookeeper.projectConnections')

export interface HomePrompt {
  initialTitle?: string
  projectPath: string
  text: string
  mode?: string
  attachments: File[]
}

export const zookeeperQuickPromptService = service<{
  /** Bound to the displayed project conversation. Never navigates to another tab. */
  forProject(opening: OpenProjectSession):
    | {
        readonly visible: boolean
        reveal(): Error | undefined
        ask(prompt: string): Error | undefined
      }
    | undefined
  openWithDraft: (
    destination: { href: string; state: object },
    prompt: HomePrompt
  ) => Promise<boolean>
  openWithPrompt: (
    projectPath: string,
    prompt: string,
    address: ProjectAddress,
    attachments?: File[],
    initialTitle?: string
  ) => Promise<void>
  attach: (
    controller: ZookeeperSessionController,
    opening?: OpenProjectSession,
    activePath?: () => string | undefined
  ) => () => void
}>('zookeeper.quickPrompt')

export type ProjectCommandContext = Parameters<
  ProjectClientCommands['connect']
>[0]
export type ProjectCommands = (
  context: ProjectCommandContext
) => ClientCommandGroup
export const projectCommandsFacet = new Facet<
  ProjectCommands,
  readonly ProjectCommands[]
>('zookeeper.projectCommands', (items) => items)
export interface ProjectClientCommands {
  connect: (context: {
    automation?: ApplicationAutomation
    opening: OpenProjectSession
    activeGroup: () => EditorAreaGroup | undefined
    isCurrent: () => boolean
    getApiToken: () => string
    confirm: (message: string) => boolean
  }) => ClientCommandTransport
}

export const projectClientCommandsService = service<ProjectClientCommands>(
  'zookeeper.projectClientCommands'
)

/** Lookups can return reference data during editing. Only Zookeeper may
 * present the result, after checking the active turn and user permissions. */
type AreaLookup = {
  command: ClientCommandDefinition
  instructions: string
  lookup: (args: Record<string, unknown>) => Promise<
    | ClientCommandError
    | {
        result: Record<string, unknown>
        display: { area_id: string; action: string; value: string }
      }
  >
}

export const areaLookupsFacet = new Facet<AreaLookup, readonly AreaLookup[]>(
  'zookeeper.areaLookups',
  (lookups) => lookups
)
