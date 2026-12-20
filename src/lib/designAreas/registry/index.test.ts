import files from '@src/lib/projectExplorer/registry'
import viewer from '@src/lib/viewer/registry'
import projects from '@src/lib/homeProjects/registry'
import manufacture from '@src/lib/manufacturing/registry'
import home from '@src/lib/home/registry'
import { Registry } from 'plankton'
import { expect, it } from 'vitest'
import { areaChoices, workspaceAreas } from '@src/lib/workspaces/matching'
import { workspaceAreasFacet } from '@src/lib/workspaces/registry/contract'
import designAreas from '@src/lib/designAreas/registry'

it('offers the design Areas on Home, project and file tabs', async () => {
  const registry = new Registry()
  try {
    await registry.configure([projects, designAreas, files, viewer])
    const areas = registry.get(workspaceAreasFacet)
    for (const scope of ['global', 'project', 'file'] as const) {
      const { choices } = areaChoices(
        workspaceAreas(areas, 'design'),
        scope,
        []
      )
      expect(choices.map((area) => area.label)).toEqual([
        '3D Viewer',
        'Project Files',
        'Projects',
        'Interface',
      ])
    }
  } finally {
    await registry.dispose()
  }
})

it('keeps one Projects and Manufacturing choice in each workspace when both plugins load', async () => {
  await using registry = new Registry()
  await registry.configure([
    home,
    projects,
    designAreas,
    manufacture,
    files,
    viewer,
  ])
  const areas = registry.get(workspaceAreasFacet)
  expect(new Set(areas.map((area) => area.id)).size).toBe(areas.length)
  for (const workspace of ['home.dashboard', 'manufacture']) {
    const { choices } = areaChoices(
      workspaceAreas(areas, workspace),
      'global',
      []
    )
    for (const label of [
      'Projects',
      'Manufacturing',
      'Project Files',
      '3D Viewer',
    ]) {
      expect(choices.filter((area) => area.label === label)).toHaveLength(1)
    }
  }
})
