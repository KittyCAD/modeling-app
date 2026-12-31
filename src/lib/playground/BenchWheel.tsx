import PlayIcon from '@src/lib/playground/PlayIcon'
import { useEffect, useId, useRef, useState } from 'react'
import css from './BenchWheel.module.css'

const actions = [
  { label: 'Inspect', icon: 'inspect' },
  { label: 'Open in Modeling', icon: 'cube' },
  { label: 'Open a different project', icon: 'folder' },
] as const

export default function BenchWheel({
  title,
  busy,
  issue,
  inspect,
  open,
  choose,
  close,
}: {
  title: string
  busy: boolean
  issue: string
  inspect: () => void
  open: () => void
  choose?: () => void
  close: () => void
}) {
  const [active, select] = useState(0)
  const menu = useRef<HTMLDivElement>(null)
  const lastScroll = useRef(-Infinity)
  const id = useId()
  const commands = [inspect, open, choose]
  useEffect(() => {
    if (!busy) menu.current?.focus({ preventScroll: true })
  }, [busy])
  function turn(direction: number) {
    const count = choose ? 3 : 2
    select((index) => (index + direction + count) % count)
  }
  function run(index: number) {
    if (!busy) commands[index]?.()
  }

  return (
    <div
      data-hud="workshop"
      className={css.overlay}
      onPointerDown={(event) => {
        if (event.target === event.currentTarget && !busy) close()
      }}
      onWheel={(event) => {
        event.stopPropagation()
        if (busy || !event.deltaY || event.ctrlKey) return
        // Treat a burst of small trackpad deltas as one step.
        const now = event.timeStamp
        if (
          event.deltaMode === 0 &&
          Math.abs(event.deltaY) < 80 &&
          now - lastScroll.current < 125
        )
          return
        lastScroll.current = now
        turn(Math.sign(event.deltaY))
      }}
    >
      <div
        className={css.dial}
        ref={menu}
        role="menu"
        aria-label="Workbench actions"
        aria-activedescendant={id + active}
        aria-describedby={id + '-hints'}
        aria-busy={busy}
        tabIndex={0}
        onKeyDown={(event) => {
          if (event.altKey || event.ctrlKey || event.metaKey) return
          event.stopPropagation()
          event.preventDefault()
          if (busy) return
          switch (event.key) {
            case 'ArrowUp':
            case 'ArrowLeft':
              turn(-1)
              break
            case 'ArrowDown':
            case 'ArrowRight':
            case 'Tab':
              turn(event.shiftKey ? -1 : 1)
              break
            case 'Enter':
            case ' ':
            case 'e':
            case 'E':
              if (!event.repeat) run(active)
              break
            case 'Escape':
              close()
              break
          }
        }}
      >
        <svg viewBox="0 0 400 400" aria-hidden="true">
          <circle className={css.base} cx="200" cy="200" r="198" />
          {actions.map(({ label }, index) => (
            <g
              key={label}
              transform={`rotate(${index * 120} 200 200)`}
              className={active === index ? css.selected : undefined}
            >
              <path
                className={css.slice}
                d="M38 101 A190 190 0 0 1 362 101 L270 158 A82 82 0 0 0 130 158 Z"
              />
              <path className={css.rim} d="M34 99 A194 194 0 0 1 366 99" />
            </g>
          ))}
          <circle className={css.hub} cx="200" cy="200" r="75" />
        </svg>
        {actions.map(({ label, icon }, index) => (
          <button
            key={label}
            id={id + index}
            role="menuitem"
            aria-label={label}
            aria-current={active === index}
            type="button"
            tabIndex={-1}
            className={css.action}
            disabled={!commands[index]}
            onMouseDown={(event) => event.preventDefault()}
            onPointerMove={(event) => {
              if (
                !busy &&
                commands[index] &&
                (event.movementX || event.movementY)
              )
                select(index)
            }}
            onClick={() => run(index)}
          >
            <span>
              <PlayIcon name={icon} />
              {label}
            </span>
          </button>
        ))}
        <div className={css.center}>
          <span>Workbench</span>
          <strong title={title}>{title}</strong>
        </div>
      </div>
      <div id={id + '-hints'} className={css.hints}>
        <span>Scroll</span>
        <span>
          <kbd>E</kbd> Select
        </span>
        <span>
          <kbd>Esc</kbd> Back
        </span>
      </div>
      {issue && (
        <p role="alert" className={css.issue}>
          {issue}
        </p>
      )}
    </div>
  )
}
