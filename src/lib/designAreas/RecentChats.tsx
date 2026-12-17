import { useState } from 'react'
import { ActionButton } from '@src/components/ActionButton'
import { ListSearch } from '@src/lib/designAreas/ListSearch'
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
  const [query, setQuery] = useState('')
  const search = query.trim().toLocaleLowerCase()
  const matches = chats.filter((chat) =>
    chat.some((text) => text.toLocaleLowerCase().includes(search))
  )

  return (
    <section
      aria-label="Recent Chats"
      className={`${styles.body} bg-default text-default`}
    >
      <div className={`${styles.content} ${styles.compact} ${styles.listArea}`}>
        <div className={`${styles.heading} ${styles.toolbar}`}>
          <ListSearch
            label="Search recent chats"
            query={query}
            onChange={setQuery}
          />
          <ActionButton
            Element="button"
            type="button"
            variant="secondary"
            size="sm"
            iconOnly
            aria-label="New chat"
            title="New chat"
            aria-disabled="true"
          >
            <svg
              aria-hidden="true"
              width="16"
              height="16"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.25"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M10 3H3v10h10V8m-6 1 1-.2L14 3.2 12.8 2 7.2 7.7z" />
            </svg>
          </ActionButton>
        </div>
        {matches.length ? (
          <ul className={`${styles.history} overflow-y-auto`}>
            {matches.map(([title, preview]) => (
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
                  <span className="block truncate text-xs text-2">
                    {preview}
                  </span>
                </ActionButton>
              </li>
            ))}
          </ul>
        ) : (
          <p role="status" className="text-2">
            No matching chats
          </p>
        )}
      </div>
    </section>
  )
}
