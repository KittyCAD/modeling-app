import { signal as createSignal } from '@preact/signals-core'
import {
  userFeaturesService,
  type UserFeaturesRegistryService,
} from '@src/registry/contracts/userFeatures'
import { workspaceAreasFacet } from '@src/lib/editors/registry/contract'
import {
  PROJECT_SHELL_FEATURE,
  waitForProjectShellSettled,
} from '@src/lib/projectSession/next/feature'
import { Registry, provide } from 'plankton'
import { expect, test } from 'vitest'
import dfmAreas from '@src/lib/dfm/registry'

test('offers the DfM Area while Workspace Areas are available', async () => {
  const enabled = createSignal(true)
  const feature = provide(userFeaturesService, {
    has: (key: string) => key === PROJECT_SHELL_FEATURE && enabled.value,
  } as unknown as UserFeaturesRegistryService)
  const registry = new Registry()
  await registry.configure([feature, dfmAreas])
  const { signal } = new AbortController()
  try {
    const ids = () => registry.get(workspaceAreasFacet).map((area) => area.id)
    await waitForProjectShellSettled(registry, signal)
    expect(ids()).toEqual(['dfm.review'])
    enabled.value = false
    await waitForProjectShellSettled(registry, signal)
    expect(ids()).toEqual([])
    enabled.value = true
    await waitForProjectShellSettled(registry, signal)
    expect(ids()).toEqual(['dfm.review'])
  } finally {
    await registry.dispose()
  }
})
