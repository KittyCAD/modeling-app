import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import type { EditorAreaGroup } from '@src/lib/editors/registry/contract'
import type {
  ClientCommandTransport,
  ClientCommandGroup,
} from '@src/lib/zookeeper/clientCommands'
import type { createProjectConnections } from '@src/lib/zookeeper/registry/projectConnections'
import type { ProjectAddress } from '@src/lib/projectSession/address'
import type { ZookeeperSessionController } from '@src/lib/zookeeper/registry/controller'
import type { ZookeeperSessionEditor } from '@src/lib/zookeeper/editorCapabilities'
import type { HomeProjectEntry } from '@src/registry/contracts/homeProjects'
import type { ProjectConversationSummary } from '@src/lib/zookeeper/registry/projectConversations'
import { contract, service, Facet } from 'plankton'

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
  watchProject: (path: string) => () => void
  conversationsFor(
    project: HomeProjectEntry
  ): readonly ProjectConversationSummary[]
  isPreviewLoading(project: HomeProjectEntry): boolean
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

export const zookeeperQuickPromptService = service<{
  openWithPrompt: (
    projectPath: string,
    prompt: string,
    address: ProjectAddress,
    attachments?: File[]
  ) => Promise<void>
  attach: (controller: ZookeeperSessionController) => () => void
}>('zookeeper.quickPrompt')

export interface ProjectCommandContext {
  opening: OpenProjectSession
  activeGroup: () => EditorAreaGroup | undefined
  isCurrent: () => boolean
  getApiToken: () => string
  confirm: (message: string) => boolean
}
type ProjectCommands = (context: ProjectCommandContext) => ClientCommandGroup
export const { projectCommandsFacet } = contract({
  projectCommandsFacet: new Facet<ProjectCommands, readonly ProjectCommands[]>(
    'zookeeper.projectCommands',
    (items) => items
  ),
})
export const projectClientCommandsService = service<{
  connect: (context: ProjectCommandContext) => ClientCommandTransport
}>('zookeeper.projectClientCommands')
