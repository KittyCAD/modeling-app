import { captureWorkspace } from '@src/lib/workspaces/workspaceTransition'
import { createPortal } from 'react-dom'
import {
  createContext,
  useContext,
  useCallback,
  useLayoutEffect,
  useState,
  type ReactNode,
} from 'react'
import {
  emptyId,
  type LayoutLeaf,
  type Workspace,
} from '@src/lib/workspaces/layout'
import type { WorkspaceSelection } from '@src/lib/workspaces/tabs'

const easing = 'cubic-bezier(0.2, 0.8, 0.2, 1)'

// The host remounts on navigation. The Tab selection signal survives across routes.
const lastLayout = new WeakMap<
  WorkspaceSelection | HTMLElement,
  {
    workspace: string | undefined
    globalId: string | undefined
    visible: Map<string, string>
  }
>()

function isHome(id: string | undefined) {
  return (
    id === 'home.dashboard' || id === 'home.composer' || id === 'home.preview'
  )
}

function slideDirection(
  selection: WorkspaceSelection,
  from: string,
  to: string
) {
  if (isHome(to)) return -1
  if (isHome(from)) return 1
  const options = selection.peek()?.options ?? []
  const start = options.findIndex((item) => item.id === from)
  const end = options.findIndex((item) => item.id === to)
  return end < start ? -1 : 1
}

/** React owns each Area in one portal. Slots move its existing DOM container. */
export function createAreaPlacement() {
  const areas = new Map<string, HTMLElement>()
  const slots = new Map<string, HTMLElement>()
  let slide: Animation | undefined

  function regionFor(id: string) {
    return areas.get(id)?.querySelector('section')
  }

  function place(id: string) {
    const area = areas.get(id)
    const slot = slots.get(id)
    if (area && slot && area.parentElement !== slot) slot.appendChild(area)
  }

  return {
    animateChanges(
      surface: HTMLElement,
      items: readonly LayoutLeaf[],
      reduceMotion: boolean,
      selection?: WorkspaceSelection,
      definition?: Workspace
    ) {
      const workspace = definition?.id
      // Scope-specific presets share a picker entry but keep distinct layouts.
      const globalId = definition?.globalId ?? workspace
      const owner = selection && workspace ? selection : surface
      const previous = lastLayout.get(owner)
      const visible = new Map<string, string>()
      for (const item of items) {
        if (!item.collapsed && item.areaId !== emptyId)
          visible.set(item.id, item.areaId)
      }
      lastLayout.set(owner, { workspace, globalId, visible })
      if (
        selection &&
        workspace &&
        !reduceMotion &&
        captureWorkspace(selection, workspace, surface)
      )
        return
      if (!previous || reduceMotion) return
      // Choosing a project adds a preview to Home and keeps its composer in place.
      const changingPreview =
        previous.workspace !== workspace &&
        isHome(previous.workspace) &&
        isHome(workspace)
      if (
        selection &&
        previous.workspace &&
        workspace &&
        previous.globalId !== globalId &&
        !changingPreview
      ) {
        const direction = slideDirection(
          selection,
          previous.workspace,
          workspace
        )
        slide = surface.animate?.(
          [
            { transform: `translateX(${direction * 7}%)`, opacity: 0.35 },
            { transform: 'translateX(0)', opacity: 1 },
          ],
          { duration: 240, easing }
        )
        return
      }
      // The composer can dock in a second commit during the same switch.
      if (slide?.playState === 'running') return
      for (const [id, type] of visible) {
        if (previous.visible.get(id) === type) continue
        if (changingPreview && (type === 'ttc' || type === 'home.composer'))
          continue
        regionFor(id)?.animate?.(
          [
            { opacity: 0, transform: 'translateY(8px) scale(0.985)' },
            { opacity: 1, transform: 'none' },
          ],
          { duration: 180, easing }
        )
      }
    },
    focus(id: string, reduceMotion: boolean) {
      const region = regionFor(id)
      if (!region?.isConnected) return false
      // Respect focus set by a form that opened with the Area.
      if (!region.contains(document.activeElement))
        region.focus({ preventScroll: true })
      if (!reduceMotion)
        region.animate?.(
          [
            { boxShadow: 'inset 0 0 0 2px #4070ff' },
            { boxShadow: 'inset 0 0 0 2px transparent' },
          ],
          { duration: 750 }
        )
      return true
    },
    attach(id: string, area: HTMLElement) {
      areas.set(id, area)
      place(id)
      return () => {
        areas.delete(id)
        area.remove()
      }
    },
    slot(id: string, element: HTMLElement) {
      slots.set(id, element)
      place(id)
      return () => {
        if (slots.get(id) === element) {
          slots.delete(id)
          const area = areas.get(id)
          const focused = document.activeElement
          // A split can replace the slot while keeping the same mounted Area.
          if (focused instanceof HTMLElement && area?.contains(focused)) {
            queueMicrotask(() => {
              if (
                focused.isConnected &&
                document.activeElement === document.body
              )
                focused.focus({ preventScroll: true })
            })
          }
          area?.remove()
        }
      }
    },
  }
}
type Placement = ReturnType<typeof createAreaPlacement>

export function AreaSlot({
  id,
  placement,
}: {
  id: string
  placement: Placement
}) {
  const slot = useCallback(
    (element: HTMLDivElement | null) => {
      if (element) return placement.slot(id, element)
    },
    [id, placement]
  )
  return (
    <div
      ref={slot}
      data-workspace-placement={id}
      data-workspace-tile=""
      className="flex h-full w-full min-h-0 min-w-0 flex-1"
    />
  )
}

// A collapsed portal retains its children while its DOM is detached.
const AreaVisibility = createContext(true)

export function useAreaVisibility() {
  return useContext(AreaVisibility)
}

export function AreaPortal({
  id,
  placement,
  children,
  visible,
}: {
  id: string
  placement: Placement
  children: ReactNode
  visible: boolean
}) {
  const [element] = useState(() => {
    const element = document.createElement('div')
    element.className = 'flex h-full w-full min-h-0 min-w-0 flex-1'
    return element
  })
  const [opened, setOpened] = useState(visible)
  useLayoutEffect(() => {
    if (visible) setOpened(true)
  }, [visible])
  useLayoutEffect(() => placement.attach(id, element), [id, placement, element])
  return visible || opened
    ? createPortal(
        <AreaVisibility.Provider value={visible}>
          {children}
        </AreaVisibility.Provider>,
        element
      )
    : null
}
