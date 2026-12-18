import { Registry } from 'plankton'
import { expect, it } from 'vitest'
import { areaChoices } from '@src/lib/workspaces/matching'
import { workspaceAreasFacet } from '@src/lib/workspaces/registry/contract'
import designAreas from '@src/lib/designAreas/registry'

it('offers the design Areas on Home, project and file tabs', async () => {
  const registry = new Registry()
  try {
    await registry.configure([designAreas])
    const areas = registry.get(workspaceAreasFacet)
    for (const scope of ['global', 'project', 'file'] as const) {
      const { choices } = areaChoices(areas, scope, [])
      expect(choices.map((area) => area.label)).toEqual([
        'Projects',
        'Manufacturing',
        'Interface',
      ])
    }
  } finally {
    await registry.dispose()
  }
})
