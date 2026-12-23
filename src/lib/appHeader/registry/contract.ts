import { contract, Facet } from 'plankton'
import type { ComponentType } from 'react'

export interface AppHeaderItemProps {
  className: string
}

/** An independently ordered contribution to one end of the application header. */
export interface AppHeaderItem {
  id: string
  order?: number
  /** Project controls require a bound tab regardless of which row displays them. */
  requiresProject?: boolean
  /** Placement in the second row when the shell has a workspace toolbar. */
  workspacePlacement?: 'start' | 'end' | 'options'
  Component: ComponentType<AppHeaderItemProps>
}

const sortByOrderProperty = (inputs: readonly AppHeaderItem[]) =>
  inputs.toSorted((a, b) => (a.order || 0) - (b.order || 0))
export const appHeaderContract = contract({
  appHeaderStartItemsFacet: new Facet<AppHeaderItem, AppHeaderItem[]>(
    'app-header-start-items',
    (inputs) => (inputs.length ? sortByOrderProperty(inputs) : [])
  ),
  appHeaderEndItemsFacet: new Facet<AppHeaderItem, AppHeaderItem[]>(
    'app-header-end-items',
    (inputs) => (inputs.length ? sortByOrderProperty(inputs) : [])
  ),
})

export const { appHeaderStartItemsFacet, appHeaderEndItemsFacet } =
  appHeaderContract
