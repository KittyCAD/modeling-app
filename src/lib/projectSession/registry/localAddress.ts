import { projectScope } from '@src/lib/projectSession/registry/projectScope'
import { scopeAddress } from '@src/lib/workspaces/registry/scopeAddresses'

export const localAddress = scopeAddress(projectScope, '/local', {
  read: (path) => ({ type: 'local', path }),
  write: (project) => (project.type === 'local' ? project.path : undefined),
})
