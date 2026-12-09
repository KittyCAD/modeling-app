import type { ProjectMenuGroup } from '@src/lib/projectSession/next/ProjectMenu/grouping'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { Facet, service } from 'plankton'
import type { ComponentType } from 'react'

/** Menu actions receive the captured project session, independently of the legacy project context. */
export interface ProjectMenuItemProps {
  session: OpenProjectSession
  className: string
  close: () => void
}

export interface ProjectMenuItem {
  id: string
  group: ProjectMenuGroup
  /** Declare visibility here so an unavailable action cannot leave an empty group separator. */
  isVisible?: (session: OpenProjectSession) => boolean
  /** Sort within this semantic group; the view controls group order. */
  order?: number
  Component: ComponentType<ProjectMenuItemProps>
}

export const projectSessionMenuService = service<{
  Component: ComponentType<{ session: OpenProjectSession }>
}>('project-session.menu')

export const projectMenuItemsFacet = new Facet<
  ProjectMenuItem,
  readonly ProjectMenuItem[]
>('project-session.menu-items', (items) =>
  items.toSorted((a, b) => (a.order ?? 0) - (b.order ?? 0))
)
