import { Menu } from '@headlessui/react'
import { AreaActionMenu } from '@src/lib/workspaces/AreaActionMenu'
import { type RefObject, useId, useRef, useState } from 'react'
import { ActionButton } from '@src/components/ActionButton'
import { MarkdownText } from '@src/components/MarkdownText'
import { useAnnouncements } from '@src/lib/announcements/useAnnouncements'
import { useApp } from '@src/lib/boot'
import mascot from '@src/lib/zookeeper/components/mel.png'
import type { ComposerPrompt } from '@src/lib/zookeeper/components/composerDraft'
import styles from './ZookeeperConversationWelcome.module.css'

const examples = [
  {
    question: 'How far will this part bend under a static load?',
    instructions: 'Show the maximum displacement and where stress peaks.',
  },
  {
    question: 'What’s the pressure drop through this passage?',
    instructions:
      'Compare the mean inlet and outlet pressures and show the flow speed.',
  },
  {
    question: 'How much drag will this part create?',
    instructions: 'Show the drag force and the flow in its wake.',
  },
].map(({ question, instructions }) => ({
  question,
  text: question + ' ' + instructions,
}))

function SimulationExamples({
  prompt: { draft, field },
}: {
  prompt: ComposerPrompt
}) {
  function choose(example: (typeof examples)[number]) {
    const input = field.current
    if (!input || input.matches(':disabled')) return
    const current = draft.text()
    // Only replace an intact example. User edits and attachments belong to the draft.
    const previous = examples.find(
      ({ text }) => current === text || current.startsWith(text + '\n')
    )
    const details = previous ? current.slice(previous.text.length + 1) : current
    const next = previous === example ? details : example.text + '\n' + details
    draft.setText(next, next.length)
    input.focus()
  }
  return (
    <div className="flex justify-center">
      <AreaActionMenu label="Try an example">
        {examples.map((example) => (
          <Menu.Item key={example.question}>
            {({ close }) => (
              <button
                type="button"
                className="menuButton ui-active:bg-primary/15"
                onClick={(event) => {
                  event.preventDefault()
                  close()
                  choose(example)
                }}
              >
                {example.question}
              </button>
            )}
          </Menu.Item>
        ))}
      </AreaActionMenu>
    </div>
  )
}

type WelcomeProps = {
  prompt?: ComposerPrompt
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
  prompt,
  announcement = 'simulations',
}: GreetingProps & WelcomeProps) {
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
        <h3 id={titleId}>
          {announcement === 'feed' ? (
            "Here's what's new in Zoo:"
          ) : (
            <>
              <span className={styles.badge}>New</span>
              {home
                ? 'Simulations are available on Pro and up.'
                : 'Simulations on Pro and up'}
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
      {announcement === 'feed' ? (
        <AnnouncementFeed />
      ) : (
        prompt && <SimulationExamples prompt={prompt} />
      )}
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
