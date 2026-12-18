import type { ReadonlySignal } from '@preact/signals-core'
import type {
  ApplicationAutomation,
  ClientCommandTransport,
} from '@src/lib/zookeeper/clientCommands'
import type { EditorAreaGroup } from '@src/lib/editors/registry/contract'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import type { EditorAreaGroup } from '@src/lib/editors/registry/contract'
import type { ClientCommandTransport } from '@src/lib/zookeeper/clientCommands'
import type { createProjectConnections } from '@src/lib/zookeeper/registry/projectConnections'
import type { ProjectAddress } from '@src/lib/projectSession/address'
import type { ZookeeperSessionController } from '@src/lib/zookeeper/registry/controller'
import type { ZookeeperSessionEditor } from '@src/lib/zookeeper/editorCapabilities'
import type { HomeProjectEntry } from '@src/registry/contracts/homeProjects'
import type { ProjectConversationSummary } from '@src/lib/zookeeper/registry/projectConversations'
import { contract, service } from 'plankton'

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
  readonly history?: {
    hasMore: ReadonlySignal<boolean>
    loading: ReadonlySignal<boolean>
    loadMore(): Promise<Error | undefined>
  }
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
  openFileStatus: (file: string) => 'ready' | 'busy' | 'unavailable'
  requestFromOpenFile: (
    file: string,
    prompt: string,
    attachments: File[],
    signal: AbortSignal
  ) => Promise<undefined | Error>
  openWithPrompt: (file: string, prompt: string) => Promise<void>
}>('zookeeper.quickPrompt')

export const projectClientCommandsService = service<{
  connect: (context: {
    automation?: ApplicationAutomation
    opening: OpenProjectSession
    activeGroup: () => EditorAreaGroup | undefined
    isCurrent: () => boolean
    getApiToken: () => string
    confirm: (message: string) => boolean
  }) => ClientCommandTransport
}>('zookeeper.projectClientCommands')
