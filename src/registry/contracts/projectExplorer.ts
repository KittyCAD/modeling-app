import type { FileEntry, Project } from '@src/lib/project'
import { Facet } from 'plankton'
import type { ReactNode } from 'react'

export interface ProjectExplorerRowContextMenuRow {
  path: string
  name: string
  isFolder: boolean
  isFake: boolean
}

export interface ProjectExplorerRowContextMenuItemContext {
  row: ProjectExplorerRowContextMenuRow
  /** Explorer state, absent when rendering a standalone file tree. */
  project?: Project
  file?: FileEntry
  readOnly?: boolean
}

export interface ProjectExplorerRowContextMenuItem {
  id: string
  order?: number
  label: ReactNode
  dataTestId?: string
  disabled?:
    | boolean
    | ((context: ProjectExplorerRowContextMenuItemContext) => boolean)
  disabledReason?:
    | string
    | ((
        context: ProjectExplorerRowContextMenuItemContext
      ) => string | undefined)
  isVisible?: (context: ProjectExplorerRowContextMenuItemContext) => boolean
  onSelect: (context: ProjectExplorerRowContextMenuItemContext) => void
}

export const projectExplorerRowContextMenuItemsFacet = new Facet<
  ProjectExplorerRowContextMenuItem,
  ProjectExplorerRowContextMenuItem[]
>('project-explorer-row-context-menu-items', (inputs) =>
  inputs.toSorted((a, b) => (a.order ?? 0) - (b.order ?? 0))
)
