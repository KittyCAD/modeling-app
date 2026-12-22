import { Facet, contract } from 'plankton'
import type { ComponentType } from 'react'
import type { CustomIconName } from '@src/components/CustomIcon'
import type { EditorAreaGroup } from '@src/lib/editors/registry/contract'

/** Contributions resolve their own live data for the tab hosting this viewport. */
export type ModelTreeArea = {
  id: string
  title: string
  order: number
  icon?: CustomIconName
  shortcut: string
  defaultCollapsed?: boolean
  Component: ComponentType<{ instance: EditorAreaGroup }>
  HeaderActions?: ComponentType
}

export const { modelTreeAreas } = contract({
  modelTreeAreas: new Facet<ModelTreeArea, readonly ModelTreeArea[]>(
    'model-tree.areas',
    (areas) => areas.toSorted((a, b) => a.order - b.order)
  ),
})
