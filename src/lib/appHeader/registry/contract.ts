import { contract, Facet } from 'plankton'
import type { ComponentType, ReactNode } from 'react'

/** A scope supplies context only to contributions that request its capability. */
export type HeaderCapability = {
  key: symbol
  provide: (item: ReactNode) => ReactNode
}

export interface AppHeaderItemProps {
  className: string
}

/** An independently ordered contribution to one end of the application header. */
export interface AppHeaderItem {
  id: string
  order?: number
  /** A workspace contribution stays hidden until the active controller provides this key. */
  requires?: symbol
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
