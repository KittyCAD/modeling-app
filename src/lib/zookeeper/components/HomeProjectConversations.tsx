import { useSignals } from '@preact/signals-react/runtime'
import type { KclManager } from '@src/lang/KclManager'
import { getHomeProjectDisplayName } from '@src/lib/homeProjects'
import {
  ConversationQuestionPreview,
  useConversationPreview,
} from '@src/lib/zookeeper/components/ConversationQuestionPreview'
import { ConversationSummaryRow } from '@src/lib/zookeeper/components/ConversationSummaryRow'
import type { ConversationStatus } from '@src/lib/zookeeper/conversationStatus'
import type { ZookeeperHomeService } from '@src/lib/zookeeper/registry/contract'
import { conversationProjectPath } from '@src/lib/zookeeper/registry/projectConversations'
import type { HomeProjectEntry } from '@src/registry/contracts/homeProjects'
import { useEffect } from 'react'

const statusLabels: Record<ConversationStatus | 'unknown', string> = {
  complete: 'Finished',
  working: 'In progress',
  error: 'Fatal issue',
  question: 'Needs an answer',
  interrupted: 'Interrupted',
  idle: 'Not started',
  unknown: 'Status unavailable',
}

export function HomeProjectConversations({
  project,
  service,
  editor,
  onOpen,
}: {
  project: HomeProjectEntry
  service: ZookeeperHomeService
  editor: KclManager
  onOpen: (conversationId: string) => void
}) {
  useSignals()
  const projectId = project.id
  const projectPath = conversationProjectPath(project)
  useEffect(() => {
    if (projectPath) return service.watchProject(projectPath)
  }, [projectPath, service])
  const { preview, setPreview, keep, close, dismiss } = useConversationPreview<{
    projectId: string
    id: string
    anchor: HTMLButtonElement
    forced: boolean
  }>()
  const previewConversation = (
    id: string,
    anchor: HTMLButtonElement,
    forced = false
  ) => {
    keep()
    if (
      !forced &&
      preview?.projectId === projectId &&
      preview.id === id &&
      preview.forced
    )
      return
    setPreview({ projectId, id, anchor, forced })
  }
  const conversations = service.conversationsFor(project)
  const activePreview = preview?.projectId === projectId ? preview : undefined
  const previewed = conversations.find(
    (item) =>
      item.id === activePreview?.id &&
      (activePreview.forced ||
        (item.question && (item.status === 'question' || item.preparing)))
  )
  const item = previewed ?? conversations[0]
  if (!item) return null
  return (
    <>
      <ul
        aria-label="Recent conversation summaries"
        className="space-y-1 px-2 pb-2 text-xs text-2"
      >
        <li key={item.id}>
          <ConversationSummaryRow
            label={item.label}
            accessibleLabel={`${item.label}, ${statusLabels[item.status]}`}
            status={item.status}
            statusLabel={statusLabels[item.status]}
            question={item.status === 'question' ? item.question : undefined}
            previewing={!!previewed}
            composing={activePreview?.forced && !!previewed}
            className="min-h-7 px-1 py-0.5"
            onSelect={() => onOpen(item.id)}
            onResume={() =>
              service.runConversationAction(project, item.id, editor, {
                type: 'resume',
              })
            }
            onPreview={(anchor, force) =>
              previewConversation(item.id, anchor, force)
            }
            onLeave={activePreview?.forced && previewed ? undefined : close}
            onCancel={() => service.cancelConversation(project, item.id)}
          />
        </li>
      </ul>
      {activePreview && previewed && (
        <ConversationQuestionPreview
          key={previewed.id}
          projectName={getHomeProjectDisplayName(project)}
          question={activePreview.forced ? undefined : previewed.question}
          anchor={activePreview.anchor}
          onOpen={keep}
          onClose={close}
          onDismiss={dismiss}
          onReply={(prompt) =>
            service.runConversationAction(project, previewed.id, editor, {
              type: 'prompt',
              prompt,
            })
          }
        />
      )}
    </>
  )
}
