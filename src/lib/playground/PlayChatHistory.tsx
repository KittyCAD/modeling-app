import PlayIcon from '@src/lib/playground/PlayIcon'
import type { useKeeper } from '@src/lib/playground/useKeeper'
import { useId, useState } from 'react'
import styles from './PlayChatHistory.module.css'

type Props = {
  keeper: Pick<
    ReturnType<typeof useKeeper>,
    'chats' | 'chatId' | 'chatBusy' | 'chatError' | 'openChat' | 'archiveChat'
  >
  close: () => void
  disabled: boolean
}

const dateFormat = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
})

export default function PlayChatHistory({ keeper, close, disabled }: Props) {
  const [archived, setArchived] = useState(false)
  const panel = useId()
  const chats = keeper.chats.filter((c) => c.archived === archived)
  const locked = disabled || keeper.chatBusy
  const active = archived ? 'Archived' : 'Recent'
  return (
    <section className={styles.history} aria-label="Project chat history">
      <div className={styles.toolbar}>
        <button
          type="button"
          title="Back to chat"
          aria-label="Back to chat"
          onClick={close}
        >
          <PlayIcon name="back" />
        </button>
        <div role="tablist" aria-label="Chat history" className={styles.tabs}>
          {['Recent', 'Archived'].map((name) => (
            <button
              key={name}
              role="tab"
              type="button"
              aria-controls={panel}
              id={panel + name}
              aria-selected={active === name}
              tabIndex={active === name ? 0 : -1}
              onClick={() => setArchived(name === 'Archived')}
              onKeyDown={(event) => {
                const { key } = event
                if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(key)) {
                  return
                }
                event.preventDefault()
                const next =
                  key === 'Home' ? false : key === 'End' ? true : !archived
                setArchived(next)
                document
                  .getElementById(panel + (next ? 'Archived' : 'Recent'))
                  ?.focus()
              }}
            >
              {name}
            </button>
          ))}
        </div>
      </div>
      <div
        role="tabpanel"
        id={panel}
        aria-labelledby={panel + active}
        className={styles.list}
        aria-busy={keeper.chatBusy}
      >
        {!chats.length && !keeper.chatError && (
          <div className={styles.status}>
            {keeper.chatBusy
              ? 'Loading chats…'
              : archived
                ? 'No archived chats.'
                : 'No recent chats in this project.'}
          </div>
        )}
        {chats.map((chat) => {
          const action = archived ? 'Restore' : 'Archive'
          const info = (
            <>
              <span className={styles.title} title={chat.title}>
                {chat.title}
              </span>
              <time
                dateTime={new Date(chat.updatedAt).toISOString()}
                title={new Date(chat.updatedAt).toLocaleString()}
              >
                {dateFormat.format(chat.updatedAt)}
              </time>
            </>
          )
          return (
            <div className={styles.row} key={chat.id}>
              {archived ? (
                <div className={styles.details}>{info}</div>
              ) : (
                <button
                  type="button"
                  className={styles.details}
                  aria-label={`Open ${chat.title}`}
                  aria-current={keeper.chatId === chat.id || undefined}
                  disabled={locked}
                  onClick={() => {
                    void keeper.openChat(chat.id).then((opened) => {
                      if (opened) close()
                    })
                  }}
                >
                  {info}
                </button>
              )}
              <button
                type="button"
                title={`${action} chat`}
                aria-label={`${action} ${chat.title}`}
                disabled={locked}
                onClick={() => {
                  void keeper.archiveChat(chat.id, !archived).then((saved) => {
                    if (saved && archived) setArchived(false)
                  })
                }}
              >
                <PlayIcon name={archived ? 'restore' : 'archive'} />
              </button>
            </div>
          )
        })}
      </div>
    </section>
  )
}
