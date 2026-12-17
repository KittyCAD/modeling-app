import { signal } from '@preact/signals-core'
import { provide, Registry } from 'plankton'
import { expect, it } from 'vitest'
import { areaChoices } from '@src/lib/workspaces/matching'
import { workspaceAreasFacet } from '@src/lib/workspaces/registry/contract'
import {
  PROJECT_SHELL_FEATURE,
  waitForProjectShellSettled,
} from '@src/lib/projectSession/next/feature'
import {
  userFeaturesService,
  type UserFeaturesRegistryService,
} from '@src/registry/contracts/userFeatures'
import designAreas from '@src/lib/designAreas/registry'

it('offers the design Areas on Home, project and file tabs while the shell is enabled', async () => {
  const registry = new Registry()
  const enabled = signal(true)
  const controller = new AbortController()
  try {
    await registry.configure([
      provide(userFeaturesService, {
        has: (flag: string, fallback: boolean) =>
          flag === PROJECT_SHELL_FEATURE ? enabled.value : fallback,
      } as UserFeaturesRegistryService),
      designAreas,
    ])
    for (const active of [true, false, true]) {
      enabled.value = active
      await waitForProjectShellSettled(registry, controller.signal)
      const areas = registry.get(workspaceAreasFacet)
      for (const scope of ['global', 'project', 'file'] as const) {
        const { choices } = areaChoices(areas, scope, [])
        expect(choices.map((area) => area.label)).toEqual(
          active ? ['Design', 'Manufacturing', 'Interface', 'Composer'] : []
        )
      }
    }
  } finally {
    await registry.dispose()
  }
})
