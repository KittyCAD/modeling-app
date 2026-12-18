import type { ReadonlySignal } from '@preact/signals-core'
import type {
  ApplicationAutomation,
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
import type { Exchange } from '@src/lib/zookeeper/zookeeperManagerMachine'
import type { ComponentType } from 'react'
import { contract, Facet, service } from 'plankton'

export interface ProjectResultActionProps {
  opening: OpenProjectSession
  exchange: Exchange
  onOpen?: () => void
}

interface ProjectResultAction {
  id: string
  Component: ComponentType<ProjectResultActionProps>
}

export const projectResultActionsFacet = new Facet<
  ProjectResultAction,
  readonly ProjectResultAction[]
>('zookeeper.projectResultActions', (items) => items)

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

export const zookeeperQuickPromptService = service<{
  openFileStatus: (file: string) => 'ready' | 'busy' | 'unavailable'
  requestFromOpenFile: (
    file: string,
    prompt: string,
    attachments: File[],
    signal: AbortSignal
  ) => Promise<undefined | Error>
  openWithPrompt: (
    projectPath: string,
    prompt: string,
    address: ProjectAddress
  ) => Promise<void>
  attach: (controller: ZookeeperSessionController) => () => void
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
