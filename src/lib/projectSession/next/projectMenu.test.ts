import { groupProjectMenuItems } from '@src/lib/projectSession/next/ProjectMenu/grouping'
import {
  projectMenuItemsFacet,
  type ProjectMenuItem,
} from '@src/lib/projectSession/next/projectMenu'
import { Registry, contribute } from 'plankton'
import { expect, it } from 'vitest'

it('orders independently contributed actions within their semantic groups', async () => {
  const registry = new Registry()
  const Component = () => null
  try {
    await registry.configure([
      contribute(
        projectMenuItemsFacet,
        (): ProjectMenuItem => ({
          id: 'home',
          group: 'navigation',
          order: 1000,
          Component,
        })
      ),
      contribute(
        projectMenuItemsFacet,
        (): ProjectMenuItem => ({
          id: 'export',
          group: 'files',
          order: 20,
          Component,
        })
      ),
      contribute(
        projectMenuItemsFacet,
        (): ProjectMenuItem => ({
          id: 'duplicate',
          group: 'project',
          order: 10,
          Component,
        })
      ),
      contribute(
        projectMenuItemsFacet,
        (): ProjectMenuItem => ({
          id: 'open',
          group: 'files',
          Component,
        })
      ),
    ])
    expect(
      groupProjectMenuItems(registry.get(projectMenuItemsFacet)).map((group) =>
        group.map((item) => item.id)
      )
    ).toEqual([['duplicate'], ['open', 'export'], ['home']])
  } finally {
    await registry.dispose()
  }
})
