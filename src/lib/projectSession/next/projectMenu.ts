import type { Editor } from '@src/lib/editors/registry/contract'

import type { ProjectMenuGroup } from '@src/components/ProjectMenu/grouping'
import type { App } from '@src/lib/app'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { Facet } from 'plankton'
import type { ComponentType } from 'react'

/** Menu actions receive the captured project session, independently of the legacy project context. */
export interface ProjectMenuItemProps {
  app: App
  session: OpenProjectSession
  className: string
  close: () => void
}

export interface ProjectMenuItem {
  id: string
  group: ProjectMenuGroup
  /** Declare visibility here so an unavailable action cannot leave an empty group separator. */
  isVisible?: (session: OpenProjectSession) => boolean
  /** Sort within this semantic group; group order is shared by both project menus. */
  order?: number
  Component: ComponentType<ProjectMenuItemProps>
}

export const projectMenuItemsFacet = new Facet<
  ProjectMenuItem,
  readonly ProjectMenuItem[]
>('project-session.menu-items', (items) =>
  items.toSorted((a, b) => (a.order ?? 0) - (b.order ?? 0))
)

export interface ProjectBreadcrumbItemProps {
  session: OpenProjectSession
  activeEditor?: Editor
}

/** Supplemental text displayed inside the project menu trigger. */
export const projectBreadcrumbItemsFacet = new Facet<
  { id: string; Component: ComponentType<ProjectBreadcrumbItemProps> },
  readonly {
    id: string
    Component: ComponentType<ProjectBreadcrumbItemProps>
  }[]
>('project-session.breadcrumb-items', (items) => items)
