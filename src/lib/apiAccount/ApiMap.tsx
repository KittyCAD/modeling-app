import { Popover } from '@headlessui/react'
import { useId, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { CustomIcon } from '@src/components/CustomIcon'
import { Logo } from '@src/components/Logo'
import {
  type APIWorkflow,
  apiWorkflows,
  deliveryAddresses,
  docsFor,
} from '@src/lib/apiAccount/apiCatalog'
import { External } from '@src/lib/apiAccount/External'
import styles from './ApiMap.module.css'

// Adapted from the API Reference map in KittyCAD/website#5130.
const icons = {
  'api-modeling': (
    <>
      <path d="M32 3 57 17.5V46L32 61 7 46V17.5ZM7 17.5 32 32l25-14.5M32 32v29" />
      <ellipse cx="32" cy="17.5" rx="12" ry="7" />
      <ellipse
        cx="19.5"
        cy="39"
        rx="6"
        ry="11"
        transform="rotate(-30 19.5 39)"
      />
      <ellipse
        cx="44.5"
        cy="39"
        rx="6"
        ry="11"
        transform="rotate(30 44.5 39)"
      />
    </>
  ),
  'api-agent': (
    <>
      <path d="M14 13h26l11 11v26l-7 7H14l-7-7V20Zm3 0V7m11 6V7m11 6V7M17 57v5m11-5v5m11-5v5M7 24H1m6 11H1m6 11H1m50-22h6m-6 11h6m-6 11h6" />
      <path d="M29 19q2 13 15 16-13 2-15 15-3-13-16-15 13-3 16-16ZM52 1q1 7 8 8-7 1-8 8-1-7-8-8 7-1 8-8Z" />
    </>
  ),
  'api-conversion': (
    <path d="M3 12h37V5l21 13-21 13v-7H3ZM61 40H24v-7L3 46l21 13v-7h37Z" />
  ),
  'api-analysis': (
    <g transform="rotate(-43 32 32)">
      <path d="M3 27h16v-3h13v3h29v9H32v15l-4-2-3-13H15L8 50H5L3 39Zm23-3v-9h4l2 9M7 27v-9l3-2 5 11M19 27v9m13-9v9m5-9v5m5-5v3m5-3v5m5-5v3m5-3v5" />
    </g>
  ),
  'api-manufacturing': (
    <>
      <path d="M17 3h30v11l-5 7H22l-5-7ZM17 13h30M25 21v6h14v-6M28 27v15l4 2 4-2V27m-8 9 8-6m-8 12 8-6" />
      <path d="M4 39h17v10h22V39h17v19H4ZM4 53h56M11 58v3h42v-3M17 29l5 5m-9 0 6 2m28-7-5 5m9 0-6 2" />
    </>
  ),
}

function Icon({ group }: { group: APIWorkflow }) {
  return (
    <svg className={styles.symbol} viewBox="0 0 64 64" aria-hidden="true">
      {icons[group.guide]}
    </svg>
  )
}

function BranchLines({ bottom }: { bottom: boolean }) {
  return (
    <svg
      className={styles.tree}
      viewBox={bottom ? '0 0 900 24' : '0 0 52 198'}
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <path
        d={
          bottom
            ? 'M450 1V22M150 22V17L159 9H741L750 17V22'
            : 'M1 33H11L18 40V158L11 165H1M1 99H51'
        }
        fill="none"
        stroke="currentColor"
        vectorEffect="non-scaling-stroke"
      />
      <path
        fill="currentColor"
        d={
          bottom
            ? 'M147 18h6v5h-6zM447 18h6v5h-6zM747 18h6v5h-6z'
            : 'M0 30h6v6H0zM0 96h6v6H0zM0 162h6v6H0z'
        }
      />
    </svg>
  )
}

function Hub() {
  return (
    <>
      <h2 className={styles.hub} aria-label="Zoo APIs">
        <Logo className={styles.mark} aria-hidden="true" /> <span>APIs</span>
      </h2>
      <svg
        className={styles.circuit}
        viewBox="0 0 1000 580"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <path
          stroke="currentColor"
          fill="none"
          strokeWidth="1.35"
          vectorEffect="non-scaling-stroke"
          d="M383 158V184L402 201M617 158V184L598 201M383 277V251L402 234M617 277V251L598 234M500 244V383"
        />
        <path
          fill="currentColor"
          d="M380 155h6v6h-6zM614 155h6v6h-6zM380 274h6v6h-6zM614 274h6v6h-6zM497 380h6v6h-6z"
        />
      </svg>
    </>
  )
}

type Task = APIWorkflow['tasks'][number] | typeof deliveryAddresses

function Details({
  group,
  task,
  anchor,
  close,
  find,
  focused,
}: {
  group: APIWorkflow
  task?: Task
  anchor: RefObject<HTMLButtonElement | null>
  close: () => void
  find: Find
  focused: boolean
}) {
  const panel = useRef<HTMLDivElement>(null)
  const dismiss = useRef<HTMLButtonElement>(null)
  const [example, show] = useState(task)
  const title = useId()
  const manufacturing = group.guide === 'api-manufacturing'
  const choices = manufacturing
    ? [...group.tasks, deliveryAddresses]
    : group.tasks

  // Keep the example beside its trigger when the user resizes or scrolls the Area.
  useLayoutEffect(() => {
    const card = panel.current
    const button = anchor.current
    const pane = button?.closest('section')
    const parent = card?.offsetParent
    if (!card || !button || !pane || !parent) return
    const place = () => {
      const area = pane.getBoundingClientRect()
      const origin = parent.getBoundingClientRect()
      const rect = button.getBoundingClientRect()
      const { width, height } = card.getBoundingClientRect()
      const right = rect.right + 12
      const left = rect.left - 12 - width
      const y = rect.top + rect.height / 2
      const side =
        right + width <= area.right - 8
          ? 'right'
          : left >= area.left + 8
            ? 'left'
            : 'center'
      const x =
        side === 'right'
          ? right
          : side === 'left'
            ? left
            : area.left + (area.width - width) / 2
      const top = Math.max(
        area.top + 8,
        Math.min(y - height / 2, area.bottom - height - 8)
      )
      card.style.left = x - origin.left + 'px'
      card.style.top = top - origin.top + 'px'
      card.dataset.side = side
      card.style.setProperty(
        '--tip',
        Math.min(height - 16, Math.max(16, y - top)) + 'px'
      )
    }
    const observer = new ResizeObserver(place)
    observer.observe(card)
    observer.observe(pane)
    pane.addEventListener('scroll', place)
    place()
    return () => {
      observer.disconnect()
      pane.removeEventListener('scroll', place)
    }
  }, [anchor])

  return (
    <Popover.Panel
      static
      focus
      ref={panel}
      role="dialog"
      aria-labelledby={title}
      className={styles.card}
    >
      <div className={styles.content}>
        <div className={styles.context}>
          <Icon group={group} />
          {example ? group.title : group.api}
          <button
            type="button"
            ref={dismiss}
            onClick={close}
            aria-label="Close example"
          >
            <CustomIcon name="close" className="h-5 w-5" aria-hidden />
          </button>
        </div>
        <div aria-live="polite">
          <h3 id={title}>{(example ?? group).title}</h3>
          <p>{(example ?? group).description}</p>
          {example && (
            <>
              <div className={styles.result}>
                <small>{manufacturing ? 'Returns' : 'Example result'}</small>
                {example.result}
              </div>
              {example.calls.length === 1 && <code>{example.calls[0]}</code>}
            </>
          )}
        </div>
        {example ? (
          example.calls.map((call) => {
            const href = docsFor(call)
            return (
              href && (
                <External key={call} href={href}>
                  {example.calls.length === 1 ? (
                    example.label
                  ) : (
                    <code>{call}</code>
                  )}
                </External>
              )
            )
          })
        ) : (
          <>
            {choices.map((item) => (
              <button
                type="button"
                key={item.name}
                className={styles.choice}
                onClick={() => {
                  dismiss.current?.focus()
                  show(item)
                }}
              >
                {item.name}
                <CustomIcon name="arrowRight" className="w-4 h-4" aria-hidden />
              </button>
            ))}
            <button
              type="button"
              className={styles.find}
              onClick={() => {
                close()
                find(focused ? undefined : group)
              }}
            >
              {focused ? 'Explore all Zoo APIs' : 'Explore ' + group.title}
            </button>
          </>
        )}
      </div>
    </Popover.Panel>
  )
}

type Find = (topic?: APIWorkflow) => void
function Node({
  group,
  task,
  find,
  focused,
}: {
  focused: boolean
  group: APIWorkflow
  task?: APIWorkflow['tasks'][number]
  find: Find
}) {
  const anchor = useRef<HTMLButtonElement>(null)
  return (
    <Popover className="contents">
      {(popover) => (
        <>
          <Popover.Button
            ref={anchor}
            className={task ? styles.leaf : styles.node}
            aria-haspopup="dialog"
          >
            {task ? (
              <span>
                <b>{task.name}</b>
                <small>{task.hint}</small>
              </span>
            ) : (
              <>
                <Icon group={group} />
                <span>
                  <span className={styles.name}>{group.title}</span>
                  <small>{group.api}</small>
                </span>
              </>
            )}
          </Popover.Button>
          {popover.open && (
            <Details
              focused={focused}
              group={group}
              task={task}
              anchor={anchor}
              close={() => popover.close()}
              find={find}
            />
          )}
        </>
      )}
    </Popover>
  )
}

export function ApiMap({ find, topic }: { find: Find; topic?: APIWorkflow }) {
  return (
    <div className={styles.map}>
      <div className={styles.hint}>
        <svg
          viewBox="0 0 20 20"
          fill="none"
          stroke="currentColor"
          strokeLinejoin="round"
          strokeLinecap="round"
          strokeWidth="1.5"
          aria-hidden="true"
        >
          <path d="m7 7 11 4-5 1.5L11 18ZM3 3l1.6 1.6M1 8h2M8 1v2M2.5 13 4 11.5M11.5 4 13 2.5" />
        </svg>
        Select a topic or task to learn more.
      </div>
      <div className={topic ? styles.localGraph : styles.graph}>
        {!topic && <Hub />}
        {(topic ? [topic] : apiWorkflows).map((group) => {
          const bottom = !!topic || group.guide === 'api-manufacturing'
          return (
            <div
              key={group.guide}
              role="group"
              aria-label={group.title}
              className={
                bottom ? styles.branch + ' ' + styles.bottom : styles.branch
              }
            >
              <Node focused={!!topic} group={group} find={find} />
              <BranchLines bottom={bottom} />
              {bottom && <BranchLines bottom={false} />}
              <div className={styles.leaves}>
                {group.tasks.map((task) => (
                  <Node
                    focused={!!topic}
                    key={task.name}
                    group={group}
                    task={task}
                    find={find}
                  />
                ))}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
