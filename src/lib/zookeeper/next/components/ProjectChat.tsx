import { AreaMenu } from '@src/lib/workspaces/AreaMenu'
import { CustomIcon } from '@src/components/CustomIcon'
import Tooltip from '@src/components/Tooltip'
import { ActionButton } from '@src/components/ActionButton'
import styles from './Conversation.module.css'
import { ReasoningContext } from '@src/lib/zookeeper/components/ReasoningControl'
import { MessageLog } from '@src/lib/zookeeper/components/MessageLog'
import { useEffect, useState } from 'react'
import { ActivityList } from '@src/lib/activity/ActivityList'
import { liveActivitiesFacet } from '@src/lib/activity/registry/contract'
import { useSignals } from '@preact/signals-react/runtime'
import { useApp } from '@src/lib/boot'
import {
  chatService,
  projectBehaviorsFacet,
} from '@src/lib/zookeeper/next/registry/contract'
import type { ProjectAreaProps } from '@src/lib/workspaces/registry/contract'
import type { Conversation } from '@src/lib/zookeeper/conversation'
import { Prompt } from '@src/lib/zookeeper/components/Prompt'

export function ProjectChatArea({ opening, active }: ProjectAreaProps) {
  useSignals()
  const registry = useApp().registry
  const service = registry.optional(chatService)?.value
  const directory = service?.drafts.ready.value ? service.directory : undefined
  const [bound, set] = useState<{
    directory: typeof directory
    opening: typeof opening
    chat: Conversation
  }>()
  useEffect(() => {
    if (directory && !opening.signal.aborted)
      set({ directory, opening, chat: directory.get(opening) })
  }, [directory, opening])
  const chat =
    bound?.opening === opening && bound.directory === directory
      ? bound.chat
      : undefined
  const messages = chat?.messages.value
  if (service && !directory) return <p>Loading drafts…</p>
  if (!chat) return <p className="p-4">Sign in to use Zookeeper.</p>
  const busy = chat.busy.value
  const readOnly = !opening.project.value.metadata.readWriteAccess
  const actions =
    readOnly || busy || chat.draft.value
      ? []
      : registry.observe(projectBehaviorsFacet).value.flatMap((behavior) => {
          if (messages?.length && !behavior.afterPrompt) return []
          const action = behavior.forProject(opening, chat, active)
          return action
            ? [{ id: behavior.id, label: behavior.label, ...action }]
            : []
        })
  return (
    <div className={`${styles.area} flex h-full min-h-0 flex-col gap-2 pb-3`}>
      <AreaMenu persistent>
        <ActionButton
          Element="button"
          variant="ghost"
          type="button"
          size="sm"
          iconOnly
          aria-label="New chat"
          disabled={busy && !chat.loadingChat.value}
          onClick={() => chat.select()}
        >
          <CustomIcon name="plus" aria-hidden />
          <Tooltip position="bottom" keepInViewport>
            New chat
          </Tooltip>
        </ActionButton>
      </AreaMenu>
      <MessageLog chat={chat} opening={opening} />
      {!readOnly && !busy && chat.history.interrupted.value && (
        <ActionButton
          Element="button"
          variant="ghost"
          size="sm"
          type="button"
          onClick={() => void chat.resume(active?.editor.src.peek())}
        >
          Resume interrupted reply
        </ActionButton>
      )}
      {chat.disconnected.value && chat.id.value && (
        <ActionButton
          Element="button"
          variant="ghost"
          size="sm"
          disabled={busy}
          onClick={() => chat.reconnect()}
        >
          Reconnect
        </ActionButton>
      )}
      {service?.drafts.problem.value && (
        <p className="rounded-lg bg-2 px-3 py-2 text-sm" role="alert">
          {service.drafts.problem.value}
        </p>
      )}
      {chat.error.value && (
        <p className="rounded-lg bg-2 px-3 py-2 text-sm" role="alert">
          {chat.error.value}
        </p>
      )}
      <ActivityList
        items={registry
          .observe(liveActivitiesFacet)
          .value.filter((item) => item.scope === opening)}
      />
      {!!chat.queue.value.length && (
        <div className={`${styles.queue} max-h-[25%] overflow-auto`}>
          {chat.queue.value.map((queued, i) => (
            <div className="flex items-center gap-2 text-xs" key={i}>
              <span className="flex-1 truncate">{queued.text}</span>
              <ActionButton
                Element="button"
                variant="ghost"
                size="sm"
                disabled={!chat.answering.value || chat.steering.value}
                onClick={() => chat.steer(i)}
              >
                {chat.steering.value && i === 0 ? 'Steering…' : 'Steer'}
              </ActionButton>
              <ActionButton
                Element="button"
                variant="ghost"
                size="sm"
                disabled={
                  !chat.answering.value || (chat.steering.value && i === 0)
                }
                onClick={() => chat.removeQueued(i)}
              >
                Remove
              </ActionButton>
            </div>
          ))}
        </div>
      )}
      {readOnly ? (
        <p>Project is read-only.</p>
      ) : (
        <ReasoningContext.Provider value={chat.modes}>
          <Prompt
            shortcuts={actions}
            draft={chat.draft}
            active={active}
            destination={{
              kind: 'fixed',
              label:
                opening.project.value.metadata.title ||
                opening.project.value.contents.name,
              description: 'This conversation belongs to this project',
            }}
            send={(text, files) => {
              chat.send(active?.editor.src.peek(), files?.references, text)
              // Only the conversation can clear its draft after socket acceptance.
              return false
            }}
            queue={chat.answering.value}
            disabled={chat.loadingChat.value}
            cancel={
              busy && !chat.loadingChat.value ? () => chat.cancel() : undefined
            }
          />
        </ReasoningContext.Provider>
      )}
    </div>
  )
}
