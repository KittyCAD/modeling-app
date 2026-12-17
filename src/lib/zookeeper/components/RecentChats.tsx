import { useSignals } from '@preact/signals-react/runtime'
import { useState } from 'react'
import { CustomIcon } from '@src/components/CustomIcon'
import { useApp } from '@src/lib/boot'
import { reportRejection } from '@src/lib/trap'
import { AreaMenu } from '@src/lib/workspaces/AreaMenu'
import { NewChatButton } from '@src/lib/zookeeper/components/NewChatButton'
import { useComposerDraft } from '@src/lib/zookeeper/components/composerDraft'
import { ConversationStatusMark } from '@src/lib/zookeeper/components/ConversationStatusMark'
import { useRecentChatNavigation } from '@src/lib/zookeeper/components/useRecentChatNavigation'
import { filterChats, type RecentChat } from '@src/lib/zookeeper/recentChats'
import { zookeeperHomeService } from '@src/lib/zookeeper/registry/contract'
import { recentChatsService } from '@src/lib/zookeeper/registry/recentChats'

const statusLabels = {
  working: 'Working',
  question: 'Waiting for input',
  complete: 'Finished',
  error: 'Error',
  interrupted: 'Interrupted',
  idle: 'Idle',
  unknown: 'Status unavailable',
}

function ChatRow({
  row,
  active,
  unread,
  onOpen,
}: {
  row: RecentChat
  active: boolean
  unread: boolean
  onOpen: () => void
}) {
  const { text, attachments } = useComposerDraft(row.key)
  const draft = !row.id || !!text || attachments.length > 0
  const status = statusLabels[row.status]
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-current={active ? 'true' : undefined}
      className={`m-0 flex w-full items-center gap-2 rounded-md border-none px-2 py-2 text-left text-default hover:bg-3 focus-visible:outline focus-visible:outline-primary ${active ? 'bg-primary/10' : 'bg-transparent'}`}
    >
      {row.id && (
        <span
          role="img"
          aria-label={status}
          title={status}
          className={`grid size-4 shrink-0 place-items-center ${row.status === 'error' ? 'text-destroy' : 'text-2'}`}
        >
          <ConversationStatusMark
            status={row.status}
            queuedPromptCount={row.queuedPromptCount}
          />
        </span>
      )}
      {draft && (
        <span
          role="img"
          aria-label="Unsent draft"
          title="Unsent draft"
          className="text-2"
        >
          <CustomIcon name="sketch" className="size-4" />
        </span>
      )}
      <span className="min-w-0 grow">
        <span className="block truncate text-xs text-2" title={row.projectName}>
          {row.projectName}
        </span>
        <span
          className={`block truncate text-sm ${unread ? 'font-bold' : ''}`}
          title={row.label}
        >
          {row.label}
        </span>
      </span>
      {unread && (
        <span
          role="img"
          aria-label="Unread"
          className="size-2 shrink-0 rounded-full bg-primary"
        />
      )}
    </button>
  )
}

export function RecentChats() {
  useSignals()
  const { registry } = useApp()
  const { open, activeKey } = useRecentChatNavigation()
  const inbox = registry.required(recentChatsService)
  const history = registry.optional(zookeeperHomeService)?.history
  const [query, setQuery] = useState('')
  const rows = filterChats(inbox.rows.value, query)
  const unread = inbox.unread.value
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-1 p-2">
      <AreaMenu>
        <NewChatButton
          label="New chat in a new project"
          onClick={() => void open()}
        />
      </AreaMenu>
      <input
        type="search"
        aria-label="Search recent chats"
        placeholder="Search recent chats"
        value={query}
        onChange={(event) => setQuery(event.currentTarget.value)}
        className="m-0 w-full min-w-0 rounded border b-4 bg-2 px-2 py-1 text-sm focus-visible:outline focus-visible:outline-primary"
      />
      <div className="min-h-0 overflow-auto">
        {rows.map((row) => (
          <ChatRow
            key={row.key}
            row={row}
            active={row.key === activeKey}
            unread={unread.has(row.key)}
            onOpen={() => {
              void open(row.project, row.id)
            }}
          />
        ))}
        {!rows.length && (
          <p className="p-2 text-xs text-2">
            {query.trim() ? 'No matching chats' : 'No recent chats'}
          </p>
        )}
        {!query.trim() && history?.hasMore.value && (
          <button
            type="button"
            disabled={history.loading.value}
            className="m-0 w-full rounded border-0 bg-transparent p-2 text-sm text-2 hover:bg-3"
            onClick={() =>
              void history
                .loadMore()
                .then((error) => {
                  if (error) reportRejection(error)
                })
                .catch(reportRejection)
            }
          >
            {history.loading.value ? 'Loading…' : 'Load older chats'}
          </button>
        )}
      </div>
    </div>
  )
}
