import { Registry, slot } from 'plankton'
import { expect, it } from 'vitest'
import { factoryArea } from '@src/lib/factory/registry'
import { workspaceAreasFacet } from '@src/lib/workspaces/registry/contract'

it('publishes a project-only Manufacturing Area and withdraws it with its provider', async ({
  onTestFinished,
}) => {
  const registry = new Registry()
  onTestFinished(() => registry.dispose())
  const areas = slot([factoryArea])
  await registry.configure([areas])
  const items = registry.observe(workspaceAreasFacet)
  expect(items.value).toMatchObject([{ id: 'factory.jobs', scope: 'project' }])
  await registry.replace(areas, [])
  expect(items.value).toEqual([])
  await registry.replace(areas, [factoryArea])
  expect(items.value).toMatchObject([{ id: 'factory.jobs', scope: 'project' }])
})
