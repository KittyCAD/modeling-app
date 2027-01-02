import type {
  PromptAttachments,
  ComposerShortcut,
} from '@src/lib/composer/registry/contract'
import type { EditorAreaGroup } from '@src/lib/editors/registry/contract'
import type { Conversation } from '@src/lib/zookeeper/conversation'
import type { ActivityItem } from '@src/lib/activity/registry/contract'
import type { AttachmentRef, MlCopilotFile } from '@kittycad/lib'
import type { ZookeeperAttachmentFetchState } from '@src/lib/zookeeper/results'
import type { createConversationCatalog } from '@src/lib/zookeeper/next/conversationCatalog'
import type { drafts } from '@src/lib/zookeeper/drafts'
import type { ReadonlySignal } from '@preact/signals-core'
import type {
  chats,
  recentChats,
  Destination,
  Recent,
} from '@src/lib/zookeeper/chats'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { Facet, service } from 'plankton'
import type { ReplyFact, ReplyInterpreter } from '@src/lib/zookeeper/replyFacts'

export const replyInterpretersFacet = new Facet<
  ReplyInterpreter,
  ReplyInterpreter
>('zookeeper.replyInterpreters', (sources) => (payload) => {
  for (const interpret of sources) {
    const detail = interpret(payload)
    if (detail) return detail
  }
})

export const ZOOKEEPER_PROJECT_DRAWER = 'zookeeper.projectDrawer'

export const zookeeperQuickPromptService = service<{
  forProject(opening: OpenProjectSession):
    | {
        readonly visible: boolean
        reveal(): Error | undefined
        ask(prompt: string | Skill): Error | undefined
      }
    | undefined
}>('zookeeper.quickPrompt')

export interface ChatService {
  opening: ReadonlySignal<OpenProjectSession | undefined>
  catalog: ReturnType<typeof createConversationCatalog>
  loadCatalog(): Promise<void>
  drafts: ReturnType<typeof drafts>
  directory: ReturnType<typeof chats>
  recent: ReturnType<typeof recentChats>
  visit: (request: Destination) => Promise<void>
  older: () => Promise<Recent[]>
  problem: ReadonlySignal<string>
}
export const chatService =
  service<ReadonlySignal<ChatService | undefined>>('zookeeper.chat')

/** Features can present their own results without owning the conversation. */
export interface ReplyContext {
  running?: boolean
  seconds?: number
  opening: OpenProjectSession
  results: ReplyFact[]
  downloads: {
    readonly states: ReadonlySignal<
      Readonly<Record<string, ZookeeperAttachmentFetchState>>
    >
    readonly fetch: (ref: AttachmentRef) => void
  }
}
export type ReplyContribution =
  | {
      interpret: (context: ReplyContext) => {
        items: readonly ActivityItem[]
        handled?: readonly MlCopilotFile[]
      }
    }
  | {
      timeline?: (
        context: ReplyContext,
        handled: ReadonlySet<MlCopilotFile>
      ) => {
        items: readonly ActivityItem[]
        handled: readonly MlCopilotFile[]
      }
      download: (
        file: MlCopilotFile,
        index: number,
        downloads: ReplyContext['downloads']
      ) => ActivityItem
    }

/** A result viewer can take responsibility for its own exports. Everything
 * else keeps a download action, including files from an absent extension. */
export function replyActivities(contributions: readonly ReplyContribution[]) {
  return (context: ReplyContext) => {
    const items: ActivityItem[] = []
    const handled = new Set<MlCopilotFile>()
    for (const source of contributions) {
      if (!('interpret' in source)) continue
      const result = source.interpret(context)
      items.push(...result.items)
      for (const file of result.handled ?? []) handled.add(file)
    }
    const fallback = contributions.find((source) => 'download' in source)
    // A dedicated viewer gets first choice of its files, including plots.
    if (fallback?.timeline) {
      const timeline = fallback.timeline(context, handled)
      items.unshift(...timeline.items)
      for (const file of timeline.handled) handled.add(file)
    }
    if (fallback)
      context.results
        .flatMap((frame) => ('files' in frame ? frame.files.files : []))
        .forEach((file, index) => {
          if (!handled.has(file))
            items.push(fallback.download(file, index, context.downloads))
        })
    return items
  }
}
export const replyActivitiesFacet = new Facet<
  ReplyContribution,
  ReturnType<typeof replyActivities>
>('zookeeper.replyActivities', replyActivities)

/** Instructions travel with an explicit invocation. A skill carries no authority to run tools. */
export type Skill = {
  readonly newChat?: boolean
  readonly instructions: string
  readonly references?: PromptAttachments['references']
  readonly files?: readonly File[]
}
export type ProjectBehavior = {
  readonly afterPrompt?: boolean
  sent?: (
    opening: OpenProjectSession,
    conversationId: string,
    projectId: string,
    requestId: string,
    type: string
  ) => void
  readonly id: string
  readonly label: string
  forProject(
    opening: OpenProjectSession,
    chat: Pick<
      Conversation,
      'id' | 'submitRequest' | 'busy' | 'messages' | 'error' | 'history'
    >,
    active?: EditorAreaGroup
  ): Pick<ComposerShortcut, 'run' | 'suggestion'> | undefined
}
export const projectBehaviorsFacet = new Facet<
  ProjectBehavior,
  readonly ProjectBehavior[]
>('zookeeper.projectBehaviors', (items) => items)
