import { Facet, contract } from 'plankton'
import type { ReadonlySignal } from '@preact/signals-core'
import type { ComponentType, ReactNode } from 'react'
import type { EditorAreaGroup } from '@src/lib/editors/registry/contract'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'

/** A project extension may share a connection across several visible Areas. */
export interface ProjectProviderProps {
  opening: OpenProjectSession
  active: ReadonlySignal<EditorAreaGroup | undefined>
  children: ReactNode
}
type ProjectProvider = {
  id: string
  Component: ComponentType<ProjectProviderProps>
}
export const { projectProvidersFacet } = contract({
  projectProvidersFacet: new Facet<ProjectProvider, readonly ProjectProvider[]>(
    'project.providers',
    (items) => items
  ),
})
