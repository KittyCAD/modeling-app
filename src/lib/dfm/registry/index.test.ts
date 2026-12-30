import { signal } from '@preact/signals-core'
import inspector from '@src/lib/dfm/registry'
import { waitForProjectShellSettled } from '@src/lib/projectSession/next/feature'
import { workspaceAreasFacet } from '@src/lib/workspaces/registry/contract'
import {
  type UserFeaturesRegistryService,
  userFeaturesService,
} from '@src/registry/contracts/userFeatures'
import { provide, Registry } from 'plankton'
import { expect, it, onTestFinished } from 'vitest'

it('adds and removes the file Area with dfm_review access', async () => {
  const registry = new Registry()
  onTestFinished(() => registry.dispose())
  const enabled = signal(false)
  const features = {
    has: (flag) => flag === 'dfm_review' && enabled.value,
  } satisfies Pick<UserFeaturesRegistryService, 'has'>
  await registry.configure([
    inspector,
    provide(userFeaturesService, features as UserFeaturesRegistryService),
  ])
  const areas = () => registry.get(workspaceAreasFacet)
  expect(areas()).toHaveLength(0)
  enabled.value = true
  await waitForProjectShellSettled(registry)
  expect(areas()).toMatchObject([
    { label: 'DfM Inspector', scope: 'file', matches: '.kcl' },
  ])
  enabled.value = false
  await waitForProjectShellSettled(registry)
  expect(areas()).toHaveLength(0)
})
