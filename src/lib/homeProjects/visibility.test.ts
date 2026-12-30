import { projectsByLibrary } from '@src/lib/homeProjects/visibility'
import type { ProjectCatalogEntry } from '@src/lib/projectLibraries/registry/catalog'
import { expect, test } from 'vitest'

test('groups filtered results in order and shares a project across its libraries', () => {
  const shared: ProjectCatalogEntry = {
    id: 'shared',
    source: 'local',
    status: 'local',
    name: 'shared',
    libraryIds: ['parent', 'child'],
    readWriteAccess: true,
  }
  const sibling = { ...shared, id: 'other', libraryIds: ['parent'] }
  const rows = projectsByLibrary([sibling, shared])
  expect(rows.get('parent')).toEqual([sibling, shared])
  expect(rows.get('child')).toEqual([shared])
  expect(rows.get('child')?.[0]).toBe(shared)
})
