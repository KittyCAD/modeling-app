import { signal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import { ListSearch } from '@src/lib/homeProjects/ListSearch'
import { listStyles as styles } from '@src/lib/homeProjects/listStyles'
import ms from 'ms'
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { ActionButton } from '@src/components/ActionButton'
import { CustomIcon } from '@src/components/CustomIcon'
import { useApp } from '@src/lib/boot'
import { reportRejection } from '@src/lib/trap'
import { AreaMenu } from '@src/lib/workspaces/AreaMenu'
import { NewChatButton } from '@src/lib/zookeeper/components/NewChatButton'
import { useComposerDraft } from '@src/lib/zookeeper/components/composerDraft'
import { ConversationStatusMark } from '@src/lib/zookeeper/components/ConversationStatusMark'
import { useRecentChatNavigation } from '@src/lib/zookeeper/components/useRecentChatNavigation'
import {
  chatsByProject,
  chatViews,
  filterChats,
  type RecentChat,
} from '@src/lib/zookeeper/recentChats'
import { zookeeperHomeService } from '@src/lib/zookeeper/registry/contract'
import { recentChatsService } from '@src/lib/zookeeper/registry/recentChats'
import chatStyles from './RecentChats.module.css'

const statusLabels = {
  working: 'Working',
  question: 'Waiting for input',
  complete: 'Finished',
  error: 'Error',
  interrupted: 'Interrupted',
  idle: 'Idle',
  unknown: 'Status unavailable',
}

function statusColor(status: RecentChat['status'], unread: boolean) {
  if (status === 'error') return 'text-destroy'
  if (status === 'question') return `text-chat ${chatStyles.question}`
  if (status === 'complete' && unread)
    return `text-chat ${chatStyles.unreadCheck}`
  return 'text-2'
}

function UnreadDot() {
  return (
    <span
      role="img"
      aria-label="Unread"
      className={`${chatStyles.unreadDot} size-2 shrink-0 rounded-full bg-chat`}
    />
  )
}

function ChatRow({
  row,
  active,
  unread,
  grouped,
  now,
  onOpen,
}: {
  row: RecentChat
  active: boolean
  unread: boolean
  grouped: boolean
  now: number
  onOpen: () => void
}) {
  const { text, attachments } = useComposerDraft(row.key)
  const draft = !row.id || !!text || attachments.length > 0
  const status = statusLabels[row.status]
  const updated = row.updatedAt > 0 ? new Date(row.updatedAt) : undefined
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-current={active ? 'true' : undefined}
      className={`m-0 flex w-full items-center gap-2 rounded-md border-none text-left text-default focus-visible:outline focus-visible:-outline-offset-2 focus-visible:outline-primary ${active ? 'bg-3/80 hover:bg-3' : 'bg-transparent hover:bg-2'}`}
    >
      {row.id && (
        <span
          role="img"
          aria-label={status}
          title={status}
          className={`grid size-4 shrink-0 place-items-center ${statusColor(row.status, unread)}`}
        >
          <ConversationStatusMark
            status={row.status}
            workingIndicator={
              <span aria-hidden="true" className={styles.workingChase} />
            }
            queuedPromptCount={row.queuedPromptCount}
          />
        </span>
      )}
      {draft && (
        <span
          role="img"
          aria-label="Unsent draft"
          title="Unsent draft"
          className="shrink-0 text-2"
        >
          <CustomIcon name="sketch" className="size-4" />
        </span>
      )}
      <span className="min-w-0 grow">
        <span
          className={`block truncate text-sm ${unread ? 'font-bold' : active ? 'font-medium' : 'font-normal'}`}
          title={row.label}
        >
          {row.label}
        </span>
        {grouped ? (
          <span className="sr-only">{row.projectName}</span>
        ) : (
          <span
            className="flex items-center gap-1 text-xs text-2"
            title={row.projectName}
          >
            <CustomIcon
              name="model"
              aria-hidden="true"
              className="size-4 shrink-0"
            />
            <span className="truncate">{row.projectName}</span>
          </span>
        )}
      </span>
      {updated && (
        <time
          className={`${chatStyles.age} shrink-0 text-xs tabular-nums text-2`}
          dateTime={updated.toISOString()}
          title={updated.toLocaleString()}
        >
          {now - row.updatedAt < 60_000 ? 'now' : ms(now - row.updatedAt)}
        </time>
      )}
      {unread && <UnreadDot />}
    </button>
  )
}

function groupCount(count: number, searching: boolean, hasMore: boolean) {
  if (searching) return `${count} ${count === 1 ? 'match' : 'matches'}`
  if (hasMore) return `${count} loaded`
  return `${count} ${count === 1 ? 'chat' : 'chats'}`
}

function ProjectGroup({
  name,
  count,
  unread,
  initiallyOpen,
  children,
}: {
  name: string
  count: string
  unread: boolean
  initiallyOpen: boolean
  children: ReactNode
}) {
  const [expanded, setExpanded] = useState(initiallyOpen)
  return (
    <li className={chatStyles.project}>
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
        className="m-0 w-full items-center gap-1 rounded-md border-none bg-transparent text-left text-sm font-medium text-default hover:bg-2 focus-visible:outline focus-visible:-outline-offset-2 focus-visible:outline-primary"
      >
        <CustomIcon
          name="caretDown"
          aria-hidden="true"
          className={`size-3 shrink-0 text-2 ${expanded ? '' : '-rotate-90'}`}
        />
        <CustomIcon
          name="model"
          aria-hidden="true"
          className="size-4 shrink-0 text-2"
        />
        <span className="grow truncate" title={name}>
          {name}
        </span>
        <span className="shrink-0 text-xs font-normal text-2">{count}</span>
        {!expanded && unread && <UnreadDot />}
      </button>
      {expanded && (
        <ul aria-label={name} className="m-0 list-none p-0 pl-5">
          {children}
        </ul>
      )}
    </li>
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
  // New Areas inherit the last choice without switching an open duplicate.
  const preference = inbox.viewPreference.value
  const selection = useMemo(() => signal(preference.current), [preference])
  const view = selection.value
  const byProject = view === 'By project'
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(timer)
  }, [])
  const chats = previewEmpty ? [] : inbox.rows.value
  const hasMore = history?.hasMore.value ?? false
  const empty = !chats.length && !hasMore && !history?.loading.value
  const rows = filterChats(chats, query)
  const searching = !!query.trim()
  const unread = inbox.unread.value
  function renderChat(row: RecentChat) {
    return (
      <li key={row.key} className="min-w-0">
        <ChatRow
          row={row}
          active={row.key === activeKey}
          unread={unread.has(row.key)}
          grouped={byProject}
          now={now}
          onOpen={() => void open(row.project, row.id)}
        />
      </li>
    )
  }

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
            className={chatStyles.newChat}
            onClick={() => void openFocusedHomeChat()}
          >
            <CustomIcon name="newConversation" aria-hidden="true" />
            <span>New Chat</span>
          </ActionButton>
        </div>
      ) : (
        <div
          className={`${styles.content} ${styles.compact} ${styles.listArea} ${chatStyles.list}`}
        >
          <div>
            {chats.length > 0 && (
              <>
                <div className={`${styles.heading} ${styles.toolbar}`}>
                  <ListSearch
                    label="Search chats"
                    placeholder="Search chats…"
                    query={query}
                    onChange={setQuery}
                  />
                  <NewChatButton inList onClick={focusPrompt} />
                </div>
                <div
                  role="group"
                  aria-label="Chat view"
                  className="mt-1 flex gap-3 border-0 border-b border-solid b-4/50"
                >
                  {chatViews.map((label) => (
                    <button
                      key={label}
                      type="button"
                      aria-pressed={label === view}
                      onClick={() => {
                        selection.value = label
                        preference.remember(label)
                      }}
                      className={chatStyles.view}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
          <ul
            key={view + query}
            className={`${styles.history} overflow-y-auto`}
          >
            {byProject
              ? Array.from(chatsByProject(rows), ([key, group], index) => (
                  <ProjectGroup
                    key={key}
                    name={group[0].projectName}
                    count={groupCount(group.length, searching, hasMore)}
                    unread={group.some((row) => unread.has(row.key))}
                    initiallyOpen={
                      searching ||
                      index < 2 ||
                      group.some((row) => row.key === activeKey)
                    }
                  >
                    {group.map(renderChat)}
                  </ProjectGroup>
                ))
              : rows.map(renderChat)}
            {!rows.length && (chats.length > 0 || !hasMore) && (
              <li>
                <p role="status" className="p-2 text-xs text-2">
                  {chats.length ? 'No matching chats' : 'Loading…'}
                </p>
              </li>
            )}
            {(!chats.length || !searching) && history && hasMore && (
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
