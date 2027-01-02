import { useAreaVisibility } from '@src/lib/workspaces/AreaPlacement'
import { useSignals } from '@preact/signals-react/runtime'
import { ListSearch } from '@src/lib/designAreas/ListSearch'
import styles from './DesignAreas.module.css'
import ms from 'ms'
import {
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { ContextMenu, ContextMenuItem } from '@src/components/ContextMenu'
import { CustomIcon } from '@src/components/CustomIcon'
import Tooltip from '@src/components/Tooltip'
import { useApp } from '@src/lib/boot'
import { reportRejection } from '@src/lib/trap'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { NewChatButton } from '@src/lib/zookeeper/components/NewChatButton'
import { useComposerDraft } from '@src/lib/zookeeper/components/composerDraft'
import type { DraftRequest } from '@src/lib/zookeeper/composerDrafts'
import { ConversationStatusMark } from '@src/lib/zookeeper/components/ConversationStatusMark'
import { useRecentChatNavigation } from '@src/lib/zookeeper/components/useRecentChatNavigation'
import {
  chatsByProject,
  chatViews,
  filterChats,
  type RecentChat,
} from '@src/lib/zookeeper/recentChats'
import { zookeeperHomeService } from '@src/lib/zookeeper/registry/contract'
import { homeComposerPrompts } from '@src/lib/zookeeper/registry/composer'
import { recentChatsService } from '@src/lib/zookeeper/registry/recentChats'
import chatStyles from './RecentChats.module.css'

const statusPresentation = {
  working: { label: 'Working', mark: 'text-2' },
  question: {
    label: 'Waiting for input',
    mark: `text-chat ${chatStyles.question}`,
  },
  complete: { label: 'Finished', mark: null },
  error: { label: 'Error', mark: 'text-destroy-80 dark:text-destroy-40' },
  interrupted: { label: 'Interrupted', mark: 'text-2' },
  idle: { label: 'Idle', mark: null },
  unknown: { label: 'Status unavailable', mark: null },
} satisfies Record<RecentChat['status'], { label: string; mark: string | null }>

function UnreadDot() {
  return (
    <span
      role="img"
      aria-label="Unread"
      className={`${chatStyles.unreadDot} mx-1 size-2 shrink-0 rounded-full bg-chat`}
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
  const { label, mark } = statusPresentation[row.status]
  const status = row.id && label
  const queued = row.status === 'working' ? (row.queuedPromptCount ?? 0) : 0
  const queueLabel = queued > 0 ? `${queued} queued` : undefined
  const updated = row.updatedAt > 0 ? new Date(row.updatedAt) : undefined
  const details = [
    row.projectName,
    status,
    queueLabel,
    draft && 'Draft',
    unread && 'Unread',
    row.id && updated?.toLocaleString(),
  ].filter(Boolean)
  let metadata: ReactNode = null
  if (draft) {
    metadata = <span>Draft</span>
  } else if (!grouped && queueLabel) {
    metadata = <span className="shrink-0 tabular-nums">{queueLabel}</span>
  } else if (updated && (!grouped || (!mark && !unread))) {
    metadata = (
      <time
        className={`${chatStyles.age} tabular-nums`}
        dateTime={updated.toISOString()}
      >
        {now - row.updatedAt < 60_000 ? 'now' : ms(now - row.updatedAt)}
      </time>
    )
  }
  return (
    <button
      type="button"
      data-chat-key={row.key}
      onClick={onOpen}
      aria-current={active ? 'true' : undefined}
      aria-label={`${row.label} ${details.join(' ')}`}
      className={`m-0 flex w-full flex-col rounded-md border-none text-left text-xs text-2 focus-visible:outline focus-visible:-outline-offset-2 focus-visible:outline-primary ${active ? 'bg-chat/10 hover:bg-chat/15' : 'bg-transparent hover:bg-2'}`}
    >
      <span className="flex w-full items-center gap-2">
        <span
          className={`flex-1 truncate text-sm text-default ${unread ? 'font-bold' : 'font-medium'}`}
        >
          {row.label}
        </span>
        {grouped && metadata}
        {mark ? (
          <span
            role="img"
            aria-label={status}
            className={`grid size-4 shrink-0 place-items-center text-sm ${mark}`}
          >
            <ConversationStatusMark
              status={row.status}
              workingIndicator={
                <span aria-hidden="true" className={styles.workingChase} />
              }
              queuedPromptCount={grouped || draft ? queued : 0}
            />
          </span>
        ) : (
          unread && <UnreadDot />
        )}
      </span>
      {!grouped && (
        <span className="flex w-full items-center gap-1">
          <span className="flex-1 truncate">{row.projectName}</span>
          {metadata}
        </span>
      )}
      <Tooltip
        keepInViewport
        hoverDelayMs={550}
        wrapperClassName="!py-1"
        contentClassName="max-w-[min(24rem,90vw)] whitespace-normal break-words text-xs"
      >
        <span className="line-clamp-4">
          {details.join(' · ')} · {row.label}
        </span>
      </Tooltip>
    </button>
  )
}

function groupCount(count: number, searching: boolean, hasMore: boolean) {
  if (!count) return null
  let unit = count === 1 ? 'chat' : 'chats'
  if (searching) unit = count === 1 ? 'match' : 'matches'
  else if (hasMore) unit = 'loaded'
  return (
    <span
      className="shrink-0 text-xs font-normal tabular-nums text-2"
      title={`${count} ${unit}`}
    >
      {count} <span className="sr-only">{unit}</span>
    </span>
  )
}

function ProjectGroup({
  row,
  count,
  unread,
  initiallyOpen,
  reveal,
  children,
}: {
  row: RecentChat
  count: ReactNode
  unread: boolean
  initiallyOpen: boolean
  reveal?: DraftRequest
  children: ReactNode
}) {
  const name = row.projectName
  const [expanded, setExpanded] = useState(initiallyOpen)
  useLayoutEffect(() => {
    if (reveal) setExpanded(true)
  }, [reveal])
  return (
    <li className={chatStyles.project}>
      <button
        type="button"
        data-chat-key={row.key}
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
        {count}
        {!expanded && unread && <UnreadDot />}
      </button>
      {expanded && (
        <ul aria-label={name} className="m-0 list-none p-0 pl-3">
          {children}
        </ul>
      )}
    </li>
  )
}

export function RecentChats() {
  useSignals()
  const { registry } = useApp()
  const { openChat, newChat, activeKey } = useRecentChatNavigation()
  const tabs = registry.optional(workspaceTabsService)
  const menuTrigger = useRef<HTMLElement | null>(null)
  const menuProject = useRef<RecentChat['project']>(undefined)
  const inbox = registry.required(recentChatsService)
  const history = registry.optional(zookeeperHomeService)?.history
  const visible = useAreaVisibility()
  useLayoutEffect(() => {
    if (visible) return history?.observeProjects()
  }, [history, visible])
  const request = registry.optional(homeComposerPrompts)?.draftRequest.value
  const [{ query, searchedDuring }, setSearch] = useState({
    query: '',
    searchedDuring: request,
  })
  const area = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLUListElement>(null)
  useLayoutEffect(() => {
    if (!request || !list.current || !area.current) return
    list.current.scrollTop = 0
    // In short Areas the toolbar and list scroll together.
    const observer = new ResizeObserver(() => {
      if (area.current?.contains(document.activeElement)) return
      list.current
        ?.querySelector('[aria-current="true"]')
        ?.scrollIntoView?.({ block: 'nearest' })
    })
    observer.observe(area.current)
    return () => observer.disconnect()
  }, [request])
  // New Areas inherit the last choice without switching an open duplicate.
  const preference = inbox.viewPreference.value
  const selection = useMemo(() => preference.open(), [preference])
  const view = selection.view
  const byProject = view === 'By project'
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(timer)
  }, [])
  const chats = inbox.rows.value
  const [progress, setProgress] = useState<{ rows: number; pages: number }>()
  const emptyPages = progress?.rows === chats.length ? progress.pages : 0
  async function loadOlderChats() {
    if (!history || history.loading.peek()) return
    const error = await history.loadMore()
    if (error) reportRejection(error)
    setProgress(
      !error && inbox.rows.peek().length === chats.length
        ? { rows: chats.length, pages: emptyPages + 1 }
        : undefined
    )
  }
  const hasMore = history?.hasMore.value ?? false
  const empty =
    !chats.length &&
    !hasMore &&
    !history?.loading.value &&
    !history?.discovering.value
  const matches = filterChats(chats, query)
  // Keep the current search intact. The next edit filters the draft normally.
  const pinned =
    request &&
    request !== searchedDuring &&
    chats[0]?.key === request.key &&
    !matches.includes(chats[0])
      ? chats[0]
      : undefined
  const rows = pinned ? [pinned, ...matches] : matches
  const searching = !!query.trim()
  const noMatches = hasMore ? 'No matches in loaded chats' : 'No matching chats'
  const unread = inbox.unread.value
  function renderChat(row: RecentChat) {
    return (
      <li key={row.key} className="min-w-0">
        <ChatRow
          row={row}
          active={row.key === (request?.key ?? activeKey)}
          unread={unread.has(row.key)}
          grouped={byProject}
          now={now}
          onOpen={
            row.key === request?.key
              ? newChat
              : () => void openChat(row.project, row.id)
          }
        />
      </li>
    )
  }

  return (
    <div ref={area} className={`${styles.body} bg-default text-default`}>
      {empty ? (
        <div className="flex min-h-full flex-col items-center justify-center gap-3 p-3 text-center">
          <CustomIcon name="chat" aria-hidden="true" className="w-10 text-2" />
          <h2 className="text-sm font-medium">No recent chats</h2>
          <NewChatButton location="empty" onClick={newChat} />
        </div>
      ) : (
        <div
          className={`${styles.content} ${styles.compact} ${styles.listArea} ${chatStyles.list}`}
        >
          <div>
            {!chats.length && hasMore && (
              <div className="grid justify-items-center gap-2 p-2 text-sm">
                <p role="status">No chats loaded yet</p>
                <NewChatButton location="empty" onClick={newChat} />
              </div>
            )}
            {chats.length > 0 && (
              <>
                <div className={`${styles.heading} ${styles.toolbar}`}>
                  <ListSearch
                    label="Search chats"
                    placeholder="Search chats…"
                    query={query}
                    onChange={(query) =>
                      setSearch({ query, searchedDuring: request })
                    }
                  />
                  <NewChatButton location="list" onClick={newChat} />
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
                        void selection.choose(label)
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
            ref={list}
            key={view + query}
            className={`${styles.history} overflow-y-auto`}
          >
            {byProject
              ? Array.from(chatsByProject(rows), ([key, group], index) => (
                  <ProjectGroup
                    key={key}
                    row={group[0]}
                    count={groupCount(
                      group.filter((row) => row.id).length,
                      searching,
                      hasMore
                    )}
                    reveal={request?.key === key ? request : undefined}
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
                  {chats.length ? noMatches : 'Loading…'}
                </p>
              </li>
            )}
            {history && hasMore && (
              <li>
                <p
                  aria-live="polite"
                  className="m-0 min-h-4 px-2 text-xs text-2"
                >
                  {emptyPages > 0 &&
                    `${emptyPages} ${emptyPages === 1 ? 'page' : 'pages'} loaded, no chats added`}
                </p>
                <button
                  type="button"
                  aria-disabled={history.loading.value}
                  className="m-0 w-full rounded border-0 bg-transparent p-2 text-sm text-2 hover:bg-3 focus-visible:outline focus-visible:-outline-offset-2 focus-visible:outline-primary"
                  onClick={() => void loadOlderChats().catch(reportRejection)}
                >
                  {history.loading.value ? 'Loading…' : 'Load older chats'}
                </button>
              </li>
            )}
          </ul>
          {tabs && (
            <ContextMenu
              className="studio-menu !w-max p-1 text-sm"
              menuTargetElement={area}
              onKeyDown={({ key }) => {
                if (key !== 'Escape') return
                const trigger = menuTrigger.current
                requestAnimationFrame(() => trigger?.focus())
              }}
              guard={({ target }) => {
                if (!(target instanceof Element)) return false
                menuTrigger.current =
                  target.closest<HTMLElement>('[data-chat-key]')
                const key = menuTrigger.current?.dataset.chatKey
                if (!key) return false
                // Bind the menu to the project even if new activity reorders the list.
                menuProject.current = inbox.rows
                  .peek()
                  .find((row) => row.key === key)?.project
                return !!menuProject.current
              }}
              items={[
                <ContextMenuItem
                  key="open-project"
                  disabled={!tabs.canNavigate.value}
                  onClick={() => {
                    const project = menuProject.current
                    if (project) {
                      void tabs
                        .openProjectInNewTab(project, 'modeling')
                        .catch(reportRejection)
                    }
                  }}
                >
                  Open project in new design tab
                </ContextMenuItem>,
              ]}
            />
          )}
        </div>
      )}
    </div>
  )
}
