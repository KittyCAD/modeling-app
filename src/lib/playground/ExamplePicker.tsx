import type { PlayExample } from '@src/lib/playground/agentProtocol'
import type { PlaygroundBridge } from '@src/lib/playground/bridge'
import PlayIcon from '@src/lib/playground/PlayIcon'
import { useState } from 'react'
import css from './Playground.module.css'

const examples = [
  {
    id: 'warehouse',
    title: 'Warehouse 01',
    description:
      'Explore the factory floor and open a bay’s KCL project in Design.',
  },
  {
    id: 'pinewater',
    title: 'Pinewater Lake',
    description:
      'Visit the workshop, paddle the lake or step through a game portal.',
  },
] as const

export default function ExamplePicker({
  open,
  starter,
  close,
}: {
  open: NonNullable<PlaygroundBridge['openExample']>
  starter: boolean
  close: () => void
}) {
  const [opening, setOpening] = useState<PlayExample>()
  const [error, setError] = useState('')

  async function create(id: PlayExample) {
    setOpening(id)
    setError('')
    try {
      const issue = await open(id)
      if (issue) setError(issue.message)
    } catch {
      setError(
        'Could not open this example. Check Local Projects for a saved copy.'
      )
    } finally {
      setOpening(undefined)
    }
  }

  return (
    <section
      className={css.examples}
      aria-label="Play examples"
      onKeyDown={(event) => {
        if (event.key === 'Tab') event.stopPropagation()
      }}
    >
      <div>
        <h2>Explore an example</h2>
        <p>
          Each example opens an editable copy in a new tab and saves it in
          Documents/Zoo.
        </p>
        <div className={css.choices}>
          {examples.map(({ id, title, description }) => (
            <button
              type="button"
              key={id}
              disabled={!!opening}
              aria-label={title}
              onClick={() => void create(id)}
            >
              <span className={css[id]} aria-hidden="true" />
              <strong>
                {opening === id ? 'Opening…' : title}
                <PlayIcon name="external" />
              </strong>
              <span>{description}</span>
            </button>
          ))}
        </div>
        {error && <p role="alert">{error}</p>}
        <button type="button" disabled={!!opening} onClick={close}>
          <PlayIcon name={starter ? 'plus' : 'back'} />
          {starter ? 'Create a game in this project' : 'Back to game'}
        </button>
      </div>
    </section>
  )
}
