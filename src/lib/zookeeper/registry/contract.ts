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
    editor: ZookeeperSessionEditor,
    action: ConversationAction
  ): Promise<Error | undefined>
  selectConversation(projectPath: string, conversationId?: string): void
  setPaneOpen(open: boolean): void
}

export const zookeeperHomeContract = contract({
  zookeeperHomeService: service<ZookeeperHomeService>('zookeeper.home'),
})

export const { zookeeperHomeService } = zookeeperHomeContract

export const zookeeperQuickPromptService = service<{
  openWithPrompt: (file: string, prompt: string) => Promise<void>
}>('zookeeper.quickPrompt')

export interface ZookeeperComposerDraft {
  prompt: string
  files: File[]
  isCurrent: () => boolean
}

export const zookeeperDraftService = service<{
  prepareForCurrentEditor: (
    editor: ZookeeperSessionEditor,
    prompt: string,
    files: File[],
    isCurrent: () => boolean
  ) => Error | undefined
  subscribeToDraft(
    projectPath: string,
    apply: (draft: ZookeeperComposerDraft) => void
  ): () => void
}>('zookeeper.draft')
