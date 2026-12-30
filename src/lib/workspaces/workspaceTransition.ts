import { matchLayout } from '@src/lib/workspaces/matchLayout'
import { navigateWithTransition } from '@src/lib/workspaces/navigationTransition'
import type {
  ActiveWorkspace,
  WorkspaceSelection,
} from '@src/lib/workspaces/tabs'

// Selection can change before React has attached the destination's Area portals.
const pending = new WeakMap<
  WorkspaceSelection,
  {
    destination: string
    mounted: (surface: HTMLElement) => void
  }
>()

export function captureWorkspace(
  selection: WorkspaceSelection,
  id: string,
  surface: HTMLElement
) {
  const transition = pending.get(selection)
  if (transition?.destination !== id) return false
  transition.mounted(surface)
  return true
}

// Read every rectangle before writing names to avoid repeated layout.
function nameTiles(surface: HTMLElement, previous: DOMRect[] = []) {
  const tiles = Array.from(
    surface.querySelectorAll<HTMLElement>('[data-workspace-tile]')
  )
  const bounds = tiles.map((tile) => tile.getBoundingClientRect())
  const pairs = matchLayout(previous, bounds)
  tiles.forEach((tile, index) => {
    const name = pairs.get(index) ?? previous.length + index
    tile.style.setProperty('--workspace-area-name', 'workspace-area-' + name)
  })
  return bounds
}

export function transitionWorkspace(
  selection: WorkspaceSelection,
  current: ActiveWorkspace,
  destination: string,
  navigate: () => void | Promise<void>
) {
  if (
    current.workspace.id === destination ||
    typeof document === 'undefined' ||
    typeof document.startViewTransition !== 'function' ||
    document.documentElement.hasAttribute('data-reduce-motion') ||
    window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
    !CSS.supports('selector(:active-view-transition-type(workspace-switch))')
  )
    return navigate()

  const canvas = document.querySelector<HTMLElement>('[data-workspace-canvas]')
  if (!canvas || canvas.hasAttribute('data-reduce-motion')) return navigate()
  const previous = nameTiles(canvas)
  if (!previous.length) return navigate()
  let target: HTMLElement | undefined
  return navigateWithTransition(
    'workspace-switch',
    navigate,
    (resolve) => {
      const transition = {
        destination,
        mounted(surface: HTMLElement) {
          target = surface
          resolve(true)
        },
      }
      pending.set(selection, transition)
      return () => {
        if (pending.get(selection) === transition) pending.delete(selection)
      }
    },
    () => {
      const active = selection.peek()
      if (
        !target?.isConnected ||
        active?.tabId !== current.tabId ||
        active.workspace.id !== destination
      )
        return false
      return nameTiles(target, previous).length > 0
    }
  )
}
