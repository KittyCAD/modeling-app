import { effect, type ReadonlySignal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent,
} from 'react'
import { ActionButton } from '@src/components/ActionButton'
import { CustomIcon } from '@src/components/CustomIcon'
import { AddAreaMenu } from '@src/lib/workspaces/AddAreaMenu'
import type { WorkspaceSelection } from '@src/lib/workspaces/tabs'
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
  selection,
  edit,
  areas,
  pointer,
  startNew,
}: {
  current?: Arrangement
  selection?: WorkspaceSelection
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
  const id = useId()
  const [available, setAvailable] = useState(0)
  useLayoutEffect(() => {
    if (!open) return
    const measure = () => {
      const right =
        bar.current?.getBoundingClientRect().right ?? window.innerWidth
      setAvailable(Math.max(0, right - 16))
    }
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [open])
  function close() {
    setOpen(false)
  }

  // Keep the source mounted while it owns pointer capture, even when the list fades.
  useLayoutEffect(() => {
    const node = bar.current
    if (!node) return
    return effect(() => {
      if (pointer.value) node.dataset.moving ??= ''
      else if (node.hasAttribute('data-moving')) {
        delete node.dataset.moving
        close()
      }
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
  const mode = (
    <span className={styles.mode}>
      <CustomIcon name="layout" className="h-4 w-4" aria-hidden />
      <span>Arranging</span>
    </span>
  )
  if (!current || edit.source)
    return (
      <div
        className={current ? styles.bar : styles.standalone}
        ref={bar}
        role="toolbar"
        aria-label="Arrange layout"
      >
        {current && mode}
        <ActionButton
          Element="button"
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => edit.pick()}
        >
          Cancel move
        </ActionButton>
      </div>
    )
  const selected = selection?.value
  const workspace =
    selected?.arrangement === current ? selected.workspace : current.definition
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
    >
      {mode}
      {(['undo', 'redo'] as const).map((action) => {
        const label = action === 'undo' ? 'Undo layout' : 'Redo layout'
        return (
          <span key={action} className={styles.history} data-tip={label}>
            <ActionButton
              Element="button"
              type="button"
              variant="ghost"
              size="sm"
              iconOnly
              aria-label={label}
              disabled={
                action === 'undo' ? !current.canUndo() : !current.canRedo()
              }
              onClick={() => current[action]()}
            >
              <CustomIcon
                aria-hidden
                className="h-4 w-4"
                name={action === 'undo' ? 'arrowTurnLeft' : 'arrowTurnRight'}
              />
            </ActionButton>
          </span>
        )
      })}
      <span className={styles.history} data-tip="Reset layout">
        <ActionButton
          Element="button"
          type="button"
          variant="ghost"
          size="sm"
          className={styles.reset}
          aria-label="Reset layout"
          disabled={!current.canReset(workspace)}
          onClick={() => current.reset(workspace)}
        >
          <CustomIcon name="arrowRotateLeft" className="h-4 w-4" aria-hidden />
          <span>Reset layout</span>
        </ActionButton>
      </span>
      <div
        className={styles.middle}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget) && !pointer.peek())
            close()
        }}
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
        <ActionButton
          Element="button"
          type="button"
          variant="ghost"
          size="sm"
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
          <CustomIcon name="caretDown" className="h-4 w-4" aria-hidden />
        </ActionButton>
        {open && (
          <div className={styles.bridge} id={id}>
            <AddAreaMenu
              areas={areas}
              search={search}
              onAdd={add}
              available={available}
              onDrag={(event, type) => startNew(event, placement(type))}
            />
          </div>
        )}
      </div>
      <ActionButton
        Element="button"
        type="button"
        variant="ghost"
        size="sm"
        onClick={current.cancel}
      >
        Cancel
      </ActionButton>
      <ActionButton
        Element="button"
        type="button"
        variant="primary"
        size="sm"
        className="!bg-primary !text-white hover:!bg-primary/90"
        onClick={current.submit}
      >
        Done
      </ActionButton>
    </div>
  )
}
