import { globalScope } from '@src/lib/workspaces/registry/globalScope'
import { scopeAddress } from '@src/lib/workspaces/registry/scopeAddresses'

export const globalAddress = scopeAddress(globalScope, '/', {
  read: () => ({ scope: 'global' }),
  write: () => '',
})
