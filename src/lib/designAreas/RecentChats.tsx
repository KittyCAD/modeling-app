import { ActionButton } from '@src/components/ActionButton'
import styles from './DesignAreas.module.css'

const chats = [
  ['Bracket', 'Round the corners of the base plate.'],
  ['Hinge', 'Make the pin removable.'],
  ['Mount', 'Add a four-hole bolt pattern.'],
  ['Drive Gear', 'Increase the tooth count to 24.'],
  ['Heat Sink', 'Space the fins evenly.'],
  ['Roller Pulley', 'Widen the groove by 2 mm.'],
]

export function RecentChats() {
  return (
    <section
      aria-label="Recent Chats"
      className={`${styles.body} bg-default text-default`}
    >
      <ul className={styles.history}>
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
    </section>
  )
}
