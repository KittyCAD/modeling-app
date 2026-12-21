import { effect, type ReadonlySignal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent,
} from 'react'
import { CustomIcon } from '@src/components/CustomIcon'
import type { Point } from '@src/lib/dragging/gesture'
import type { Editing } from '@src/lib/workspaces/AreaControls'
import {
  emptyId,
  leaves,
  updateLayout,
  type Arrangement,
  type LayoutLeaf,
} from '@src/lib/workspaces/layout'
import { insertArea } from '@src/lib/workspaces/layoutEdits'
import { area } from '@src/lib/workspaces/presets'
import type { AreaContribution } from '@src/lib/workspaces/registry/contract'
import styles from './ArrangeBar.module.css'

function placement(type: AreaContribution) {
  return area(crypto.randomUUID(), type.scope, type.id)
}

export function ArrangeBar({
  current,
  edit,
  areas,
  pointer,
  startNew,
}: {
  current?: Arrangement
  edit: Editing
  areas: readonly AreaContribution[]
  pointer: ReadonlySignal<Point | undefined>
  startNew: (e: PointerEvent<HTMLElement>, item: LayoutLeaf) => void
}) {
  useSignals()
  const bar = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const id = useId()
  const results = areas.filter((a) =>
    (a.label + ' ' + a.scope).toLowerCase().includes(query.trim().toLowerCase())
  )
  function close() {
    setOpen(false)
    setQuery('')
  }

  // Keep the source mounted while it owns pointer capture, even when the list fades.
  useLayoutEffect(() => {
    const node = bar.current
    if (!node) return
    let bounds: DOMRect | undefined
    return effect(() => {
      const point = pointer.value
      if (!point) {
        if (bounds) {
          close()
          bounds = undefined
        }
        delete node.dataset.moving
        delete node.dataset.near
        return
      }
      bounds ??= node.getBoundingClientRect()
      node.dataset.moving = ''
      node.toggleAttribute(
        'data-near',
        point.x > bounds.left - 36 &&
          point.x < bounds.right + 36 &&
          point.y > bounds.top - 36 &&
          point.y < bounds.bottom + 36
      )
    })
  }, [pointer])

  useLayoutEffect(() => {
    if (!open) return
    const outside = (event: globalThis.PointerEvent) => {
      if (event.target instanceof Node && !bar.current?.contains(event.target))
        close()
    }
    document.addEventListener('pointerdown', outside, true)
    return () => document.removeEventListener('pointerdown', outside, true)
  }, [open])
  function add(type: AreaContribution) {
    const items = leaves(edit.root)
    const gap = items.find((a) => a.areaId === emptyId)
    const target = items.find((a) => !a.collapsed) ?? items[0]
    const item = placement(type)
    edit.update(
      gap
        ? updateLayout(edit.root, gap.id, () => item)
        : insertArea(edit.root, target.id, item, 'right')
    )
    close()
    trigger.current?.focus()
  }
  if (!current || edit.source)
    return (
      <div className={styles.bar} ref={bar}>
        <button type="button" onClick={() => edit.pick()}>
          Cancel move
        </button>
      </div>
    )
  return (
    <div
      className={styles.bar}
      ref={bar}
      role="toolbar"
      aria-label="Arrange layout"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open && !pointer.peek()) {
          e.preventDefault()
          e.stopPropagation()
          close()
          trigger.current?.focus()
        }
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget) && !pointer.peek())
          close()
      }}
    >
      {(['undo', 'redo'] as const).map((action) => {
        const label = action === 'undo' ? 'Undo layout' : 'Redo layout'
        return (
          <span key={action} className={styles.history} data-tip={label}>
            <button
              type="button"
              aria-label={label}
              disabled={
                action === 'undo' ? !current.canUndo() : !current.canRedo()
              }
              onClick={() => current[action]()}
            >
              <CustomIcon
                aria-hidden
                className="h-6 w-6"
                name={action === 'undo' ? 'arrowTurnLeft' : 'arrowTurnRight'}
              />
            </button>
          </span>
        )
      })}
      <div
        className={styles.middle}
        onPointerEnter={(e) => {
          if (e.pointerType === 'mouse' && !e.buttons && !pointer.peek())
            setOpen(true)
        }}
        onPointerLeave={(e) => {
          if (
            e.pointerType === 'mouse' &&
            !pointer.peek() &&
            !e.currentTarget.contains(document.activeElement)
          )
            close()
        }}
      >
        <button
          type="button"
          ref={trigger}
          aria-expanded={open}
          aria-controls={open ? id : undefined}
          aria-label="Add Area"
          onClick={() => {
            setOpen(true)
            requestAnimationFrame(() => {
              search.current?.focus()
              search.current?.select()
            })
          }}
        >
          <CustomIcon name="plus" className="h-4 w-4" aria-hidden />{' '}
          <span>Add Area</span>
          <CustomIcon name="caretUp" className="h-4 w-4" aria-hidden />
        </button>
        {open && (
          <div className={styles.bridge} id={id}>
            <div className={styles.panel}>
              <label>
                <CustomIcon name="search" className="h-4 w-4" aria-hidden />
                <input
                  ref={search}
                  aria-label="Search Areas"
                  placeholder="Search Areas"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && results[0]) {
                      e.preventDefault()
                      add(results[0])
                    }
                    if (e.key === 'ArrowDown') {
                      e.preventDefault()
                      bar.current
                        ?.querySelector<HTMLButtonElement>('[data-area-choice]')
                        ?.focus()
                    }
                  }}
                />
              </label>
              <div className={styles.list}>
                {results.map((type) => (
                  <button
                    type="button"
                    key={type.id}
                    data-area-choice=""
                    onPointerDown={(e) => {
                      if (
                        e.pointerType === 'touch' &&
                        !(
                          e.target instanceof Element &&
                          e.target.closest('[data-grip]')
                        )
                      )
                        return
                      startNew(e, placement(type))
                    }}
                    onClick={() => add(type)}
                  >
                    <CustomIcon
                      name={type.icon ?? 'layout'}
                      aria-hidden
                      className="h-4 w-4 shrink-0"
                    />
                    <span className="truncate">{type.label}</span>
                    <small>{type.scope}</small>
                    <span data-grip="">
                      <CustomIcon
                        aria-hidden
                        className="h-4 w-4"
                        name="sixDots"
                      />
                    </span>
                  </button>
                ))}
                {!results.length && <p role="status">No matching Areas</p>}
              </div>
            </div>
          </div>
        )}
      </div>
      <button type="button" onClick={current.cancel}>
        Cancel
      </button>
      <button type="button" className={styles.submit} onClick={current.submit}>
        Submit
      </button>
    </div>
  )
}
