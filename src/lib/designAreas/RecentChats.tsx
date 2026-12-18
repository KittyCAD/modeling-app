import { useSignals } from '@preact/signals-react/runtime'
import { ListSearch } from '@src/lib/homeProjects/ListSearch'
import { listStyles as styles } from '@src/lib/homeProjects/listStyles'
import { useEffect, useRef, useState } from 'react'
import { ActionButton } from '@src/components/ActionButton'
import { Spinner } from '@src/components/Spinner'
import { useReducedMotion } from '@src/lib/settings/ReduceMotionContext'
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

function WorkingIndicator() {
  const reduced = useReducedMotion()
  return (
    <Spinner
      aria-hidden="true"
      className={`size-4 ${reduced ? '[&>circle]:animate-none' : ''}`}
    />
  )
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
  const accent =
    row.status === 'question' || (row.status === 'complete' && unread)
  const statusColor =
    row.status === 'error' ? 'text-destroy' : accent ? 'text-chat' : 'text-2'
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-current={active ? 'true' : undefined}
      className={`m-0 flex w-full items-center gap-2 rounded-md border-none px-2 py-2 text-left text-default hover:bg-2 focus-visible:outline focus-visible:-outline-offset-2 focus-visible:outline-primary ${active ? 'bg-primary/10' : 'bg-transparent'}`}
    >
      {row.id && (
        <span
          role="img"
          aria-label={status}
          title={status}
          className={`grid size-4 shrink-0 place-items-center ${statusColor}`}
        >
          <ConversationStatusMark
            status={row.status}
            workingIndicator={<WorkingIndicator />}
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
        <span
          className={
            unread
              ? 'block truncate text-sm font-bold'
              : 'block truncate text-sm font-medium'
          }
          title={row.projectName}
        >
          {row.projectName}
        </span>
        <span className="block truncate text-xs text-2" title={row.label}>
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
  const { open, openFocusedHomeChat, workspacePrompt, activeKey } =
    useRecentChatNavigation()
  const body = useRef<HTMLDivElement>(null)
  const pending = useRef<(() => void) | undefined>(undefined)
  useEffect(() => () => pending.current?.(), [])
  function focusPrompt() {
    pending.current?.()
    const surface = body.current?.closest('[data-layout-surface]')
    const id = workspacePrompt()
    if (!surface || !id) return
    // Wait for the first-prompt field when the previous conversation unmounts.
    const selector = `[data-area-id="${CSS.escape(id)}"] textarea[data-zookeeper-composer]:not([data-follow-up])`
    const focus = () => {
      const field = surface.querySelector<HTMLTextAreaElement>(selector)
      if (!field || field.matches(':disabled')) return false
      field.focus()
      return document.activeElement === field
    }
    if (focus()) return
    // The composer may still be loading in the newly mounted Area.
    const observer = new MutationObserver(() => {
      if (focus()) stop()
    })
    const stop = () => {
      observer.disconnect()
      clearTimeout(timer)
      pending.current = undefined
    }
    const timer = setTimeout(stop, 5000)
    pending.current = stop
    observer.observe(surface, {
      childList: true,
      subtree: true,
      attributeFilter: ['disabled', 'data-follow-up'],
    })
  }
  const inbox = registry.required(recentChatsService)
  const [previewEmpty, setPreviewEmpty] = useState(false)
  const history = previewEmpty
    ? undefined
    : registry.optional(zookeeperHomeService)?.history
  const [query, setQuery] = useState('')
  const chats = previewEmpty ? [] : inbox.rows.value
  const empty =
    !chats.length && !history?.hasMore.value && !history?.loading.value
  const rows = filterChats(chats, query)
  const unread = inbox.unread.value
  return (
    <div ref={body} className={`${styles.body} bg-default text-default`}>
      {import.meta.env.DEV && (
        <AreaMenu>
          <ActionButton
            Element="button"
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              setQuery('')
              setPreviewEmpty(!previewEmpty)
            }}
          >
            {previewEmpty ? 'Show chats' : 'Show empty state'}
          </ActionButton>
        </AreaMenu>
      )}
      {empty ? (
        <div className="flex min-h-full flex-col items-center justify-center gap-3 p-3 text-center">
          <CustomIcon name="chat" aria-hidden="true" className="w-10 text-2" />
          <h2 className="text-sm font-medium">No recent chats</h2>
          <ActionButton
            Element="button"
            type="button"
            variant="zookeeper"
            size="md"
            onClick={() => void openFocusedHomeChat()}
          >
            <CustomIcon name="newConversation" aria-hidden="true" />
            <span>New Chat</span>
          </ActionButton>
        </div>
      ) : (
        <div
          className={`${styles.content} ${styles.compact} ${styles.listArea}`}
        >
          {chats.length > 0 && (
            <div className={`${styles.heading} ${styles.toolbar}`}>
              <ListSearch
                label="Search recent chats"
                query={query}
                onChange={setQuery}
              />
              <NewChatButton inList onClick={focusPrompt} />
            </div>
          )}
          <ul key={query} className={`${styles.history} overflow-y-auto`}>
            {rows.map((row) => (
              <li key={row.key} className="min-w-0">
                <ChatRow
                  row={row}
                  active={row.key === activeKey}
                  unread={unread.has(row.key)}
                  onOpen={() => {
                    void open(row.project, row.id)
                  }}
                />
              </li>
            ))}
            {!rows.length && (chats.length > 0 || !history?.hasMore.value) && (
              <li>
                <p role="status" className="p-2 text-xs text-2">
                  {chats.length ? 'No matching chats' : 'Loading…'}
                </p>
              </li>
            )}
            {(!chats.length || !query.trim()) && history?.hasMore.value && (
              <li>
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
              </li>
            )}
          </ul>
        </div>
      )}
    </div>
  )
}
