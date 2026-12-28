import fc from 'fast-check'
import {
  catalogProjectDisplayNameExists,
  findCatalogProjectByPath,
} from '@src/lib/projectLibraries/catalog'
import type { ProjectCatalogEntry } from '@src/lib/projectLibraries/registry/catalog'
import { describe, expect, test } from 'vitest'

test('resolves local and cloud catalog entries without matching a different project', () => {
  const local: ProjectCatalogEntry = {
    id: 'local',
    source: 'local',
    status: 'local',
    name: 'local',
    localProjectPath: '/projects/local',
    readWriteAccess: true,
  }
  const remote: ProjectCatalogEntry = {
    id: 'cloud:one',
    source: 'remote',
    status: 'cloud-only',
    name: 'one',
    remoteProjectId: 'one',
    projectPath: '/provider-projects/one',
    readWriteAccess: true,
  }
  const entries = [local, remote]
  expect(findCatalogProjectByPath(entries, local.localProjectPath!)).toBe(local)
  expect(findCatalogProjectByPath(entries, '/provider-projects/one')).toBe(
    remote
  )
  expect(
    findCatalogProjectByPath(entries, '/provider-projects/two')
  ).toBeUndefined()
  expect(
    findCatalogProjectByPath(entries, '/projects/local/nested')
  ).toBeUndefined()
})

describe('project title uniqueness within libraries', () => {
  test('renaming away and back accepts a title shared with another library', () => {
    fc.assert(
      fc.property(
        fc.string({ minLength: 1 }),
        fc.uuid(),
        fc.uuid(),
        (title, localLibrary, cloudLibrary) => {
          fc.pre(localLibrary !== cloudLibrary)
          const local: ProjectCatalogEntry = {
            id: 'local',
            source: 'local',
            status: 'local',
            name: 'local',
            title: 'Renamed',
            libraryIds: [localLibrary],
            readWriteAccess: true,
          }
          const cloud: ProjectCatalogEntry = {
            id: 'cloud',
            source: 'remote',
            status: 'cloud-only',
            name: 'cloud',
            title,
            libraryIds: [cloudLibrary],
            readWriteAccess: true,
          }
          const entries = [local, cloud]
          expect(
            catalogProjectDisplayNameExists({
              entries,
              requestedName: title.replace('.kcl', ''),
              projectId: local.id,
            })
          ).toBe(false)
          cloud.libraryIds = [localLibrary, cloudLibrary]
          expect(
            catalogProjectDisplayNameExists({
              entries,
              requestedName: title.replace('.kcl', ''),
              projectId: local.id,
            })
          ).toBe(true)
        }
      )
    )
  })
})
