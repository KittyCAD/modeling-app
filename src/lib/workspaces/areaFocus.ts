import {
  openAndRevealArea,
  type AvailableArea,
} from '@src/lib/workspaces/automation'
import { leaves, type Arrangement } from '@src/lib/workspaces/layout'

/** Prefer the invoking Area, then a visible placement, before opening a new one. */
export function placeArea(
  arrangement: Arrangement,
  source: HTMLElement,
  choices: readonly AvailableArea[]
) {
  const surface = source.closest('[data-layout-surface]')
  if (!surface) return
  const current = source.closest<HTMLElement>('[data-area-id]')?.dataset.areaId
  const placements = leaves(arrangement.get()).filter((item) =>
    choices.some((choice) => choice.id === item.areaId)
  )
  if (current && placements.some((item) => item.id === current))
    return { id: current, surface }
  const existing = placements.find((item) => !item.collapsed) ?? placements[0]
  const choice =
    choices.find((item) => item.id === existing?.areaId) ?? choices[0]
  if (!choice) return
  const id = openAndRevealArea(arrangement, choice)
  return id instanceof Error ? id : { id, surface }
}

/** A lazy Area may mount after the initiating action. User focus wins if
 * it moves elsewhere while the requested control is loading. */
export function focusAreaControl(
  { surface, id }: { surface: Element; id: string },
  source: HTMLElement,
  control: string
) {
  const selector = `[data-area-id="${CSS.escape(id)}"] ${control}`
  const focus = () => {
    const field = surface.querySelector<HTMLElement>(selector)
    if (!field || field.matches(':disabled')) return false
    field.focus()
    return document.activeElement === field
  }
  if (focus()) return
  // The control may still be loading in the newly mounted Area.
  const observer = new MutationObserver(() => {
    if (focus()) stop()
  })
  // Workspace can refocus the trigger and the Area as it expands.
  // Stop waiting if the user moves on to another control.
  const onFocus = ({ target }: FocusEvent) => {
    if (target === source) return
    if (target instanceof HTMLElement && target.dataset.areaId === id) return
    stop()
  }
  const stop = () => {
    observer.disconnect()
    document.removeEventListener('focusin', onFocus)
    clearTimeout(timer)
  }
  // zds-performance-exception: resource-cleanup -- Stop observing if the requested control never mounts.
  const timer = setTimeout(stop, 5000)
  document.addEventListener('focusin', onFocus)
  observer.observe(surface, {
    childList: true,
    subtree: true,
    attributeFilter: ['disabled', 'data-follow-up'],
  })
  return stop
}
