import { Menu, Portal } from '@headlessui/react'
import { useSignals } from '@preact/signals-react/runtime'
import { useRef } from 'react'
import { HeaderMenu } from '@src/components/layout/Panel/HeaderMenu'
import {
  canRequestBrowserAlerts,
  requestBrowserAlerts,
} from '@src/lib/notifications/browserNotification'
import type { NotificationFeed } from '@src/lib/notifications/registry/contract'
import { AreaMenu } from '@src/lib/workspaces/AreaMenu'
import { areaNotice } from '@src/lib/workspaces/areaNotice'
import styles from './Activity.module.css'

export function Activity({ history }: { history: NotificationFeed }) {
  useSignals()
  const menu = useRef<HTMLDivElement>(null)
  const entries = history.entries.value
  return (
    <>
      <AreaMenu>
        <button
          type="button"
          className={styles.action}
          disabled={!history.unread.value}
          onClick={() => history.markRead()}
        >
          Mark all read
        </button>
        <button
          type="button"
          className={styles.action}
          disabled={!entries.length}
          onClick={() => history.clear()}
        >
          Clear
        </button>
        {canRequestBrowserAlerts() && (
          <Portal.Group as="div" ref={menu} target={menu}>
            <HeaderMenu buttonLabel="Activity menu">
              <Menu.Item>
                <button
                  type="button"
                  className="menuButton"
                  title="Show notification previews when this tab is in the background"
                  onClick={() => void requestBrowserAlerts()}
                >
                  Enable browser notifications
                </button>
              </Menu.Item>
            </HeaderMenu>
          </Portal.Group>
        )}
      </AreaMenu>
      <div className={styles.feed}>
        {history.temporary.value && (
          <p role="status" className={areaNotice.info}>
            History is available for this session only.
          </p>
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
            className="m-0 flex w-full items-baseline gap-2 rounded-md border-0 bg-transparent p-2 text-left text-sm hover:bg-2/50 focus-visible:outline focus-visible:outline-1 focus-visible:outline-primary"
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
