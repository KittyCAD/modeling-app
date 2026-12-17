import { ActionButton } from '@src/components/ActionButton'
import { Logo } from '@src/components/Logo'
import styles from './Composer.module.css'

const chats = [
  ['Bracket', 'Round the corners of the base plate.'],
  ['Hinge', 'Make the pin removable.'],
  ['Mount', 'Add a four-hole bolt pattern.'],
  ['Drive Gear', 'Increase the tooth count to 24.'],
  ['Heat Sink', 'Space the fins evenly.'],
  ['Roller Pulley', 'Widen the groove by 2 mm.'],
]

const icons = {
  'Hide Recent Chats': 'M3 3h10q1 0 1 1v8q0 1-1 1H3q-1 0-1-1V4q0-1 1-1ZM6 3v10',
  'New chat': 'M10 3H3v10h10V8m-6 1 1-.2L14 3.2 12.8 2 7.2 7.7z',
  'Toggle project preview':
    'M3 3h10q1 0 1 1v8q0 1-1 1H3q-1 0-1-1V4q0-1 1-1ZM10 3v10',
  'Attach a file': 'm5 8 4-4a2 2 0 0 1 3 3l-5 5a3 3 0 0 1-4-4l5-5',
  'Voice input':
    'M6 4a2 2 0 0 1 4 0v3a2 2 0 0 1-4 0ZM4 7a4 4 0 0 0 8 0M8 11v3M6 14h4',
  'Send message': 'M8 13V3M4 7l4-4 4 4',
}

function Tool({ label }: { label: keyof typeof icons }) {
  return (
    <ActionButton
      Element="button"
      type="button"
      aria-disabled="true"
      aria-label={label}
      title={label}
      variant={label === 'Send message' ? 'zookeeper' : 'secondary'}
      size="sm"
      iconOnly
    >
      <svg
        width="16"
        height="16"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d={icons[label]} />
      </svg>
    </ActionButton>
  )
}

export function Composer() {
  return (
    <section
      aria-label="Composer"
      className={`${styles.area} bg-default text-default`}
    >
      <aside className={`${styles.history} bg-2/60`} aria-label="Recent Chats">
        <h2 className="px-2 py-1 text-xs font-semibold text-2">Recent Chats</h2>
        <ul>
          {chats.map(([title, preview]) => (
            <li key={title} className="min-w-0">
              <ActionButton
                Element="button"
                type="button"
                aria-disabled="true"
                variant="ghost"
                size="lg"
                className="w-full text-left"
              >
                <span className="block truncate text-sm font-medium">
                  {title}
                </span>
                <span className="block truncate text-xs text-2">{preview}</span>
              </ActionButton>
            </li>
          ))}
        </ul>
      </aside>
      <div className={styles.conversation}>
        <div className={styles.controls}>
          <Tool label="Hide Recent Chats" />
          <Tool label="New chat" />
          <Tool label="Toggle project preview" />
        </div>
        <div className={styles.prompt}>
          <Logo
            className={`${styles.logo} text-primary`}
            role="img"
            aria-label="Zoo"
          />
          <textarea
            aria-label="Message Zookeeper"
            placeholder="What would you like to design?"
            rows={1}
            className="w-full resize-none rounded-md border-0 bg-2 text-sm text-default placeholder:text-2 focus:bg-3/50"
          />
          <div className={styles.actions}>
            <Tool label="Attach a file" />
            <Tool label="Voice input" />
            <Tool label="Send message" />
          </div>
        </div>
      </div>
    </section>
  )
}
