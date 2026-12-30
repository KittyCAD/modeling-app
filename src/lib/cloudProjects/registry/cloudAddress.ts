import { projectScope } from '@src/lib/projectSession/registry/projectScope'
import { scopeAddress } from '@src/lib/workspaces/registry/scopeAddresses'

export const cloudAddress = scopeAddress(projectScope, '/project', {
  read: (projectId) => ({ type: 'cloud', projectId }),
  write: (project) =>
    project.type === 'cloud' ? project.projectId : undefined,
})
