import { type RefObject, useId, useRef, useState } from 'react'
import { ActionButton } from '@src/components/ActionButton'
import { MarkdownText } from '@src/components/MarkdownText'
import { reportRejection } from '@src/lib/trap'
import { useAnnouncements } from '@src/lib/announcements/useAnnouncements'
import { useApp } from '@src/lib/boot'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import mascot from '@src/lib/zookeeper/components/mel.png'
import styles from './ZookeeperConversationWelcome.module.css'

type WelcomeProps = {
  announcement?: 'simulations' | 'feed'
}

type GreetingProps = {
  home?: boolean
  heading: RefObject<HTMLHeadingElement | null>
}

export function ZookeeperConversationWelcome(props: WelcomeProps) {
  const heading = useRef<HTMLHeadingElement>(null)
  return (
    <div className={styles.projectWelcome}>
      <ZookeeperGreeting heading={heading} />
      <ZookeeperAnnouncements {...props} heading={heading} />
    </div>
  )
}

export function ZookeeperGreeting({ home, heading }: GreetingProps) {
  return (
    <div
      data-zookeeper-welcome=""
      data-testid="ml-ephant-conversation-welcome"
      className={styles.greeting}
    >
      <img className={styles.mascot} src={mascot} alt="Zookeeper" />
      <h2
        ref={heading}
        tabIndex={-1}
        className={home ? 'text-2xl' : 'text-[21px]'}
      >
        Hello, I’m Zookeeper.
      </h2>
      <p className="mt-2 text-xs text-2">
        {home ? (
          <>
            Describe what you want to design. <br />
            Refine it with me or edit it directly in CAD.
          </>
        ) : (
          <>
            Describe a part and I’ll model it. <br />
            You can edit it directly in CAD.
          </>
        )}
      </p>
    </div>
  )
}

export function ZookeeperAnnouncements({
  home,
  heading,
  announcement = 'simulations',
}: GreetingProps & WelcomeProps) {
  const { registry } = useApp()
  const titleId = useId()
  const [dismissed, setDismissed] = useState(false)
  return (
    <section
      aria-labelledby={titleId}
      inert={dismissed}
      aria-hidden={dismissed}
      className={styles.announcements}
    >
      <div className={styles.banner}>
        <h3
          id={titleId}
          aria-label={
            home && announcement === 'simulations'
              ? 'New Simulations are available on Pro and up.'
              : undefined
          }
        >
          {announcement === 'feed' ? (
            "Here's what's new in Zoo:"
          ) : (
            <>
              <span className={styles.badge}>New</span>
              <span>
                {home ? 'Simulations are available on ' : 'Simulations on '}
                <button
                  type="button"
                  className="m-0 border-0 bg-transparent p-0 text-link underline underline-offset-2 [font:inherit] hover:bg-transparent focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                  onClick={() => {
                    void registry
                      .required(workspaceTabsService)
                      .openGlobal('account', 'account.billing')
                      .catch(reportRejection)
                  }}
                >
                  Pro and up
                </button>
                {home && '.'}
              </span>
            </>
          )}
        </h3>
        <ActionButton
          Element="button"
          type="button"
          variant="ghost"
          size="sm"
          iconOnly
          iconStart={{ icon: 'close' }}
          aria-label="Dismiss announcements"
          onClick={() => {
            setDismissed(true)
            heading.current?.focus({ preventScroll: true })
          }}
        />
      </div>
      {announcement === 'feed' && <AnnouncementFeed />}
    </section>
  )
}

function AnnouncementFeed() {
  const token = useApp().auth.useToken()
  const { banners, loading, failed } = useAnnouncements(token)
  return (
    <div
      className="max-h-32 overflow-y-auto px-2 py-2 text-[13px] leading-5 text-2"
      aria-live="polite"
    >
      {loading
        ? 'Loading announcements…'
        : failed
          ? 'Couldn’t load announcements.'
          : banners.length === 0
            ? 'No announcements right now.'
            : banners.map(({ id, title, body }) => (
                <article key={id} className="mb-3 last:mb-0">
                  <h4 className="text-sm font-medium text-default">{title}</h4>
                  {body && (
                    <MarkdownText as="div" text={body} allowImages={false} />
                  )}
                </article>
              ))}
    </div>
  )
}
