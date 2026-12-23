import { signal } from '@preact/signals-core'
import { cloudAddress } from '@src/lib/cloudProjects/registry/cloudAddress'
import { projectScope } from '@src/lib/projectSession/registry/projectScope'
import { localAddress } from '@src/lib/projectSession/registry/localAddress'
import { globalScope } from '@src/lib/workspaces/registry/globalScope'
import { globalAddress } from '@src/lib/workspaces/registry/globalAddress'
import {
  scopeAddresses,
  type ScopeAddresses,
} from '@src/lib/workspaces/registry/scopeAddresses'
import type { ScopeToken } from '@src/lib/workspaces/registry/tabScopes'

export const testAddresses: ScopeAddresses = scopeAddresses(
  signal(
    new Map<string, ScopeToken>([
      ['global', globalScope],
      ['project', projectScope],
    ])
  ),
  signal([globalAddress, localAddress, cloudAddress])
)
