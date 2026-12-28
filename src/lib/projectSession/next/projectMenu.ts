import type { MenuLabels } from '@src/menu/channels'
import type { ProjectMenuGroup } from '@src/lib/projectSession/next/ProjectMenu/grouping'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { Facet } from 'plankton'
import type { ComponentType } from 'react'

/** Menu actions receive the captured project session, independently of the legacy project context. */
export interface ProjectMenuItemProps {
  session: OpenProjectSession
  className: string
  close: () => void
}

// The tab menu restores focus on unmount. Give the command input focus afterward.
export function openProjectMenuCommand(
  { session, close }: Pick<ProjectMenuItemProps, 'session' | 'close'>,
  open: () => void
) {
  if (session.signal.aborted) return
  close()
  requestAnimationFrame(() => {
    if (!session.signal.aborted) open()
  })
}

export interface ProjectMenuItem {
  id: string
  group: ProjectMenuGroup
  /** Declare visibility here so an unavailable action cannot leave an empty group separator. */
  isVisible?: (session: OpenProjectSession) => boolean
  /** Sort within this semantic group; the view controls group order. */
  order?: number
  /** Resolve the target at invocation time. Return a reason when the action is unavailable. */
  native?: {
    label: MenuLabels
    run: (session: OpenProjectSession) => string | undefined
  }
  Component: ComponentType<ProjectMenuItemProps>
}

export const projectMenuItemsFacet = new Facet<
  ProjectMenuItem,
  readonly ProjectMenuItem[]
>('project-session.menu-items', (items) =>
  items.toSorted((a, b) => (a.order ?? 0) - (b.order ?? 0))
)
