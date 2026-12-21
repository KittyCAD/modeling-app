import { useId, useRef, useState, useSyncExternalStore } from 'react'
import { SimulationStarters } from '@src/lib/zookeeper/components/SimulationStarters'
import type { ComposerPrompt } from '@src/lib/zookeeper/components/composerDraft'
import { ActionButton } from '@src/components/ActionButton'
import { MarkdownText } from '@src/components/MarkdownText'
import { useAnnouncements } from '@src/lib/announcements/useAnnouncements'
import { useApp } from '@src/lib/boot'
import styles from './ZookeeperConversationWelcome.module.css'

export const ZookeeperConversationWelcome = ({
  variant = 'project',
  prompt,
  announcement = 'simulations',
}: {
  variant?: 'project' | 'global'
  prompt: ComposerPrompt
  announcement?: 'simulations' | 'feed'
}) => {
  const titleId = useId()
  const [dismissed, setDismissed] = useState(false)
  const greeting = useRef<HTMLHeadingElement>(null)
  const globalComposer = variant === 'global'
  return (
    <div
      data-zookeeper-welcome=""
      data-testid="ml-ephant-conversation-welcome"
      data-dismissed={dismissed || undefined}
      className={
        styles.welcome + (globalComposer ? '' : ' mx-auto max-w-sm px-4 py-6')
      }
    >
      <div
        className={
          styles.greeting +
          (globalComposer ? ' flex items-center gap-4' : ' text-center')
        }
      >
        <div
          className={`bg-img-mel size-[4.5rem] shrink-0 rounded-xl ${globalComposer ? '' : 'mx-auto mb-3'}`}
          role="img"
          aria-label="Zookeeper"
        />
        <div className={styles.copy + ' flex-1'}>
          <h2
            ref={greeting}
            tabIndex={-1}
            className="text-lg font-semibold tracking-tight"
          >
            Hello there, I’m Zookeeper.
          </h2>
          <p className="mt-1 text-sm text-2">
            {globalComposer
              ? 'I can help you build, edit, analyze, and manufacture parametric CAD models.'
              : 'I can help you build and edit parametric CAD models in this project.'}
          </p>
          <h3
            id={titleId}
            aria-hidden={dismissed}
            className={styles.intro + ' text-sm font-normal text-2'}
          >
            Here's what's new in Zoo:
          </h3>
        </div>
      </div>
      <section
        aria-labelledby={titleId}
        inert={dismissed}
        aria-hidden={dismissed}
        className={
          styles.announcements +
          ' relative flex flex-col overflow-hidden rounded-xl bg-chat/5 text-sm shadow-[0_0_16px] shadow-chat/25'
        }
      >
        <div className="absolute right-2 top-2">
          <ActionButton
            Element="button"
            type="button"
            variant="ghost"
            size="sm"
            iconOnly
            iconStart={{ icon: 'close', iconClassName: '!size-6' }}
            aria-label="Dismiss announcements"
            onClick={() => {
              setDismissed(true)
              greeting.current?.focus({ preventScroll: true })
            }}
          />
        </div>
        {announcement === 'feed' ? (
          <AnnouncementFeed />
        ) : (
          <SimulationPrompts prompt={prompt} />
        )}
      </section>
    </div>
  )
}

function SimulationPrompts({ prompt }: { prompt: ComposerPrompt }) {
  const { draft, field } = prompt
  const question = useSyncExternalStore(draft.subscribe, draft.text)
  return (
    <>
      <h4 className="flex flex-wrap items-center gap-x-2 pl-4 pr-12 pt-2.5 font-semibold">
        <span className="inline-flex items-center gap-1 text-xl font-bold tracking-tight text-primary">
          NEW
          <svg
            aria-hidden="true"
            viewBox="0 0 20 20"
            className="size-6 shrink-0"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinejoin="round"
            strokeLinecap="round"
          >
            <path d="M7 6 16 2.5v13L7 12H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h3Zm0 0v6m-3 0 1.5 5.5h3L7 12M16 7a2 2 0 0 1 0 4" />
          </svg>
        </span>{' '}
        Simulations on Pro
      </h4>
      <div className="min-h-0 flex-1 px-3 pb-3 pt-2">
        <SimulationStarters
          question={question}
          onChoose={(text) => {
            const input = field.current
            if (!input || input.matches(':disabled')) return
            draft.setText(text, text.length)
            input.focus()
          }}
        />
      </div>
    </>
  )
}

function AnnouncementFeed() {
  const token = useApp().auth.useToken()
  const { banners, loading, failed } = useAnnouncements(token)
  return (
    <div
      className="min-h-0 overflow-y-auto pl-4 pr-12 py-3 text-[13px] leading-5 text-2"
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
