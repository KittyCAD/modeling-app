import { useSignals } from '@preact/signals-react/runtime'
import type { NotificationFeed } from '@src/lib/notifications/registry/contract'
import { AreaMenu } from '@src/lib/workspaces/AreaMenu'
import styles from './Activity.module.css'

export function Activity({ history }: { history: NotificationFeed }) {
  useSignals()
  const entries = history.entries.value
  return (
    <>
      <AreaMenu>
        <button
          type="button"
          className="m-0 border-0 bg-transparent px-1 text-xs"
          disabled={!history.unread.value}
          onClick={() => history.markRead()}
        >
          Mark all read
        </button>
        <button
          type="button"
          className="m-0 border-0 bg-transparent px-1 text-xs"
          disabled={!entries.length}
          onClick={() => history.clear()}
        >
          Clear
        </button>
      </AreaMenu>
      <div className={styles.feed}>
        {history.temporary.value && (
          <p role="status">History is available for this session only.</p>
        )}
        {!entries.length && (
          <p className="m-auto p-4 text-center text-sm text-2">
            No recent activity
          </p>
        )}
        {entries.map((item) => (
          <button
            key={item.id}
            type="button"
            className="m-0 flex w-full items-baseline gap-2 rounded-md border-0 bg-transparent p-2 text-left text-sm hover:bg-3"
            onClick={() => history.markRead(item.id)}
          >
            <span
              className={
                'h-2 w-2 shrink-0 rounded-full ' +
                (item.read ? 'bg-transparent' : 'bg-primary')
              }
              aria-label={item.read ? 'Read' : 'Unread'}
            />
            <span
              className={
                'min-w-0 flex-1 [overflow-wrap:anywhere] ' +
                (item.read ? 'text-2' : 'font-medium')
              }
            >
              {item.kind === 'error' && (
                <strong className="text-destroy">Error: </strong>
              )}
              {item.message}
            </span>
            <time
              className="text-xs text-2"
              dateTime={new Date(item.time).toISOString()}
              title={new Date(item.time).toLocaleString()}
            >
              {new Date(item.time).toLocaleTimeString([], {
                hour: 'numeric',
                minute: '2-digit',
              })}
            </time>
          </button>
        ))}
      </div>
    </>
  )
}
