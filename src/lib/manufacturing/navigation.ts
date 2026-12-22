import type { GlobalNavigation } from '@src/lib/workspaces/registry/contract'
import {
  selectedResource,
  type createWorkspaceTabs,
} from '@src/lib/workspaces/tabs'
import { validate } from 'uuid'

/** A job is addressable even without a source project or an account history row. */
export const jobNavigation = {
  kind: 'global',
  read(params) {
    const id = params.get('job')
    if (id === null) return
    const valid = validate(id)
    return {
      defaultWorkspace: 'manufacture',
      kind: 'manufacturing.job',
      id: valid ? id : null,
      label: valid ? 'Job ' + id.slice(0, 8) : 'Unavailable job',
    }
  },
  publish: (job) => ({ job }),
} satisfies GlobalNavigation

export function selectedJob(tabs: ReturnType<typeof createWorkspaceTabs>) {
  const resource = selectedResource(tabs)
  return resource?.kind === 'manufacturing.job' ? resource.id : undefined
}
