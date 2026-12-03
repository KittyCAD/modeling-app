import { Facet } from 'plankton'
import type { ComponentType } from 'react'

/** UI that remains mounted while the selected route or project changes. */
export interface AppShellRail {
  id: string
  Component: ComponentType
}

export const appShellRailsFacet = new Facet<
  AppShellRail,
  readonly AppShellRail[]
>('app-shell-rails', (rails) => rails)
