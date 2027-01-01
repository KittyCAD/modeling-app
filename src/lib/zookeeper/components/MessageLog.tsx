import { ActionButton } from '@src/components/ActionButton'
import styles from './MessageLog.module.css'
import { ZookeeperAttachment } from '@src/lib/zookeeper/next/components/ZookeeperAttachment'
import { ZookeeperAttachmentPreview } from '@src/lib/zookeeper/components/ZookeeperAttachmentPreview'
import { getZookeeperAttachmentKey } from '@src/lib/zookeeper/results'
import { ReplyResults } from '@src/lib/zookeeper/components/ReplyResults'
import { memo, useLayoutEffect, useRef, useState } from 'react'
import { Markdown } from '@src/lib/zookeeper/components/ReplyDetail'
import { defaultRangeExtractor, useVirtualizer } from '@tanstack/react-virtual'
import { useSignals } from '@preact/signals-react/runtime'
import type { Conversation } from '@src/lib/zookeeper/conversation'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
const Reply = memo(function Reply({ text }: { text: string }) {
  const [feedback, show] = useState('')
  return (
    <div data-zookeeper-reply="" className={styles.reply}>
      <Markdown text={text} />
      <ActionButton
        Element="button"
        variant="ghost"
        size="sm"
        iconStart={{ icon: 'clipboard' }}
        type="button"
        data-zookeeper-copy=""
        className="mt-1 text-xs text-2"
        onClick={() =>
          void navigator.clipboard.writeText(text).then(
            () => show('Copied'),
            () => show('Copy failed')
          )
        }
      >
        {feedback || 'Copy reply'}
      </ActionButton>
    </div>
  )
})

/** Measurements and scroll position belong to this view. Two Areas showing
 * the same conversation can read different parts of its history. */
export function MessageLog({
  chat,
  opening,
}: {
  chat: Conversation
  opening: OpenProjectSession
}) {
  useSignals()
  const messages = chat.messages.value
  const busy = chat.busy.value
  const list = useRef<HTMLDivElement>(null)
  const header = useRef<HTMLDivElement>(null)
  const pinned = useRef(true)
  // While the reader is still at the old page boundary, measuring overscan
  // above it can move the anchor before the browser delivers its scroll event.
  const boundary = useRef<{ index: number; top: number } | undefined>(undefined)
  const previous = useRef<{
    prepended: number
    first?: number
    header: number
    indices: number[]
  }>({ prepended: 0, header: 0, indices: [] })
  const first = messages.at(0)?.key
  // Keep the reader's rows mounted until the scroll event catches up with
  // the prepend. Measuring the new top rows first would shift the anchor.
  const before = previous.current
  const added = messages.prepended - before.prepended
  const position =
    added > 0 &&
    before.first !== undefined &&
    messages.at(added)?.key === before.first
      ? added
      : 0
  const floor = first === before.first ? boundary.current?.index : undefined
  const virtual = useVirtualizer<HTMLDivElement, HTMLDivElement>({
    count: messages.length,
    getScrollElement: () => list.current,
    getItemKey: messages.keyAt,
    estimateSize: (i) => (messages.row(i).role === 'user' ? 56 : 80),
    overscan: 6,
    rangeExtractor:
      position > 0
        ? () => before.indices.map((i) => i + position)
        : floor !== undefined
          ? (range) =>
              range.startIndex < floor
                ? before.indices
                : defaultRangeExtractor(range).filter((index) => index >= floor)
          : defaultRangeExtractor,
  })
  const items = virtual.getVirtualItems()
  const height = virtual.getTotalSize()
  useLayoutEffect(() => {
    const node = list.current
    if (!node) return
    const offset = header.current?.offsetHeight ?? 0
    if (first !== before.first) {
      if (position > 0) {
        // A page can start midway through a reply. Older tool results join
        // above its answer, increasing the height of an already mounted row.
        const anchor = virtual.measurementsCache[position]
        const measured =
          virtual.elementsCache.get(anchor.key)?.offsetHeight ?? anchor.size
        const growth = measured - anchor.size
        // Record it before scrolling so ResizeObserver cannot apply the same
        // correction again after the row moves above the scroll offset.
        if (growth) virtual.resizeItem(position, measured)
        node.scrollTop += anchor.start + growth + offset - before.header
        boundary.current = { index: position, top: node.scrollTop }
        pinned.current = false
      } else {
        boundary.current = undefined
        pinned.current = true
      }
    }
    if (pinned.current) node.scrollTop = node.scrollHeight
    previous.current = {
      prepended: messages.prepended,
      first,
      header: offset,
      indices: items.map((item) => item.index),
    }
  })
  return (
    <div
      role="log"
      data-testid="zookeeper-conversation-scroll"
      ref={list}
      className={`${styles.scroll} flex min-h-0 flex-1 flex-col overflow-auto text-sm`}
      onScrollCapture={({ currentTarget: n }) => {
        if (boundary.current && n.scrollTop !== boundary.current.top)
          boundary.current = undefined
      }}
      onScroll={({ currentTarget: n }) => {
        pinned.current = n.scrollHeight - n.clientHeight - n.scrollTop <= 1
      }}
    >
      <div className="mt-auto shrink-0 text-center" ref={header}>
        {chat.loadingChat.value && (
          <p className="py-3 text-sm text-2" role="status">
            Loading conversation…
          </p>
        )}
        {chat.history.cursor.value && (
          <ActionButton
            Element="button"
            variant="ghost"
            size="sm"
            disabled={chat.history.loading.value}
            onClick={() => chat.loadOlder()}
          >
            {chat.history.loading.value
              ? 'Loading older messages...'
              : 'Load older messages'}
          </ActionButton>
        )}
        {chat.history.problem.value && (
          <p role="alert">{chat.history.problem.value}</p>
        )}
      </div>
      <div className="relative w-full shrink-0" style={{ height }}>
        {items.map(({ index: i, start, key }) => {
          const message = messages.row(i)
          const running =
            busy &&
            i === messages.length - 1 &&
            !message.text &&
            !message.notice
          const timing =
            message.role === 'user' ? messages.at(i + 1)?.timing : undefined
          return (
            <div
              key={key}
              data-index={i}
              ref={virtual.measureElement}
              className={`${styles.row} absolute left-0 top-0 w-full flow-root`}
              style={{ transform: 'translateY(' + start + 'px)' }}
            >
              {message.role === 'user' ? (
                <div className="flex flex-col items-end gap-2 pb-4">
                  {timing && (
                    <time
                      className="self-center text-xs text-2"
                      dateTime={new Date(timing.started).toISOString()}
                    >
                      {new Date(timing.started).toLocaleString(undefined, {
                        month: 'short',
                        day: 'numeric',
                        hour: 'numeric',
                        minute: '2-digit',
                      })}
                    </time>
                  )}
                  <p
                    className={`${styles.request} m-0 whitespace-pre-wrap rounded-xl rounded-br-sm bg-chat/10 px-3 py-2 ring-1 ring-inset ring-chat/20`}
                  >
                    {message.text}
                  </p>
                  {message.requestId &&
                    chat.actionsFor(message.requestId)?.map((action, index) => (
                      <p className="text-xs text-2 mb-1" key={index}>
                        {action.label}{' '}
                        {action.undo && (action.canUndo?.() ?? true) && (
                          <ActionButton
                            Element="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => void action.undo?.()}
                          >
                            Undo
                          </ActionButton>
                        )}
                      </p>
                    ))}
                  {message.attachments?.map((file, index) => {
                    const ref = file.attachment_ref
                    const state =
                      ref &&
                      chat.downloads.states.value[
                        getZookeeperAttachmentKey(ref)
                      ]
                    return (
                      <ZookeeperAttachment
                        key={index}
                        file={file}
                        className="ml-2 mb-2 inline-flex items-center gap-1 rounded border p-1 text-xs"
                        fetchState={state}
                        onFetch={
                          ref ? () => chat.downloads.fetch(ref) : undefined
                        }
                      >
                        <ZookeeperAttachmentPreview
                          file={state?.status === 'loaded' ? state.file : file}
                        />
                        {file.mimetype.startsWith('image/') && (
                          <span className="sr-only">{file.name}</span>
                        )}
                      </ZookeeperAttachment>
                    )
                  })}
                </div>
              ) : (
                <div className="space-y-4">
                  {(message.results || running) && (
                    <ReplyResults
                      results={message.results ?? []}
                      running={running}
                      seconds={message.timing?.seconds}
                      opening={opening}
                      downloads={{
                        states: chat.downloads.states,
                        fetch: chat.downloads.fetch,
                      }}
                    />
                  )}
                  {message.notice ? (
                    <p className="whitespace-pre-wrap break-words p-2">
                      {message.notice === 'error' && <strong>Error — </strong>}
                      {message.text}
                    </p>
                  ) : message.text ? (
                    <Reply text={message.text} />
                  ) : null}
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
