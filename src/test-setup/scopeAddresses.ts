import type { LoadInput } from '@src/lib/navigation/navigation'
import type { ProjectAddress } from '@src/lib/projectSession/address'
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

export type TestProjectLoader = (
  address: ProjectAddress,
  input: LoadInput
) => unknown

export function testScopeAddresses(
  loadProject?: TestProjectLoader
): ScopeAddresses {
  return scopeAddresses(
    signal(
      new Map([
        ['global', { scope: globalScope }],
        ['project', { scope: projectScope }],
      ] as const)
    ),
    signal([globalAddress, localAddress, cloudAddress]),
    ({ scope }) =>
      async (input) => {
        if (scope !== projectScope) return
        const address = projectScope.context(input.url.pathname)
        if (address) await loadProject?.(address, input)
      }
  )
}
export const testAddresses = testScopeAddresses()
