import type { ReadonlySignal } from '@preact/signals-core'
import type { ActiveWorkspace } from '@src/lib/workspaces/tabs'
import type { ProjectLibraryInitialProject } from '@src/lib/projectLibraries'
import { Facet, service } from 'plankton'

type ProjectSample = {
  value: string
  name: string
  description?: string
} & (
  | { createLocal: () => Promise<Error | undefined> }
  | {
      load: () => Promise<{
        requestedProjectName: string
        initialProject: ProjectLibraryInitialProject
      }>
    }
)

export const projectSamplesFacet = new Facet<
  readonly ProjectSample[],
  ReadonlyMap<string, ProjectSample>
>('home.projectSamples', (catalogs) => {
  const samples = new Map<string, ProjectSample>()
  for (const sample of catalogs.flat()) {
    if (!samples.has(sample.value)) samples.set(sample.value, sample)
  }
  return samples
})

export const homeInvitation = service<{
  tryHome: (selection: ActiveWorkspace) => void | Promise<void>
  prompt: ReadonlySignal<
    { dismiss: () => void; makeDefault: () => void } | undefined
  >
}>('home.invitation')
