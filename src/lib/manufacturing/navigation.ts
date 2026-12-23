import { globalNavigation } from '@src/lib/workspaces/globalNavigation'
import {
  selectedResource,
  type createWorkspaceTabs,
} from '@src/lib/workspaces/tabs'
import { validate } from 'uuid'

/** A job is addressable even without a source project or an account history row. */
export const jobNavigation = globalNavigation('job', (id) => {
  const valid = id && validate(id)
  return {
    defaultWorkspace: 'manufacture',
    kind: 'manufacturing.job',
    id: valid ? id : null,
    label: valid ? 'Job ' + id.slice(0, 8) : 'Unavailable job',
    missingWorkspace: 'This job is unavailable. Manufacturing is disabled.',
  }
})

export function selectedJob(tabs: ReturnType<typeof createWorkspaceTabs>) {
  const resource = selectedResource(tabs)
  return resource?.kind === 'manufacturing.job' ? resource.id : undefined
}
