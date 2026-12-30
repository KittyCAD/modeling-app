import { globalNavigation } from '@src/lib/workspaces/globalNavigation'
import {
  selectedResource,
  type createWorkspaceTabs,
} from '@src/lib/workspaces/tabs'
import { validate } from 'uuid'

/** A job is addressable even without a source project or an account history row. */
const jobAddress = globalNavigation('job', (id) => {
  const valid = id && validate(id)
  return {
    defaultWorkspace: 'manufacture',
    kind: 'manufacturing.job',
    id: valid ? id : null,
    label: valid ? 'Job ' + id.slice(0, 8) : 'Unavailable job',
    missingWorkspace: 'This job is unavailable. Manufacturing is disabled.',
  }
})

export const jobNavigation = {
  ...jobAddress,
  publish(id: string, quote = false) {
    const params = jobAddress.publish(id)
    if (quote) params.quote = 'true'
    return params
  },
  read(params: URLSearchParams) {
    const job = jobAddress.read(params)
    return job && params.get('quote') === 'true'
      ? { ...job, kind: 'manufacturing.quote' }
      : job
  },
}

export function isJobResource(kind?: string) {
  return kind === 'manufacturing.job' || kind === 'manufacturing.quote'
}

export function selectedJob(tabs: ReturnType<typeof createWorkspaceTabs>) {
  const resource = selectedResource(tabs)
  return isJobResource(resource?.kind) ? resource : undefined
}
