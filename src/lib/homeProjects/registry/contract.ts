import { service } from 'plankton'
import type { ProjectAddress } from '@src/lib/projectSession/address'

/** Capture the library shown at confirmation so a settings change cannot redirect a write. */
export interface NewProjectDestination {
  label: string
  create: () => Promise<{ path: string; address: ProjectAddress } | undefined>
}
export const newProjectService = service<{
  destination: () => NewProjectDestination | undefined
}>('home.newProject')
