import { getSortFunction } from '@src/lib/sorting'
import { describe, expect, it, vi } from 'vitest'
import { localCatalogEntries } from '@src/lib/projectLibraries/localCatalog'

vi.mock('@src/lib/fs-zds', async () => ({
  default: (await import('@chainner/node-path')).posix,
}))

const folder = (path: string, projectId?: string) => ({
  path,
  projectId,
  name: 'bracket',
  cloudProjectId: 'historical-cloud-id',
  readWriteAccess: true,
})

describe('local catalog entries', () => {
  it('combines overlapping libraries by normalized path without flagging the same folder as a copy', () => {
    const entries = localCatalogEntries([
      { libraryId: 'parent', projects: [folder('/projects/bracket/', 'same')] },
      { libraryId: 'child', projects: [folder('/projects/bracket', 'same')] },
    ])
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({
      localProjectPath: '/projects/bracket',
      libraryIds: ['parent', 'child'],
    })
    expect(entries[0].duplicateProjectIdPaths).toBeUndefined()
  })

  it('keeps folders with a historical cloud ID independent and flags only matching local IDs', () => {
    const entries = localCatalogEntries([
      {
        libraryId: 'local',
        projects: [folder('/a', 'same'), folder('/b', 'same'), folder('/c')],
      },
    ])
    expect(entries.map((entry) => entry.duplicateProjectIdPaths)).toEqual([
      ['/b'],
      ['/a'],
      undefined,
    ])
    for (const entry of entries) {
      expect(entry.remoteProjectId).toBeUndefined()
      expect(entry.deleteRemoteOnDelete).toBe(false)
      expect(entry.status).toBe('local')
    }
  })
})

it('sorts recent local entries by directory time even when names sort differently', () => {
  const rows = localCatalogEntries([
    {
      libraryId: 'local',
      projects: [
        { ...folder('/a'), name: 'Alpha', modified: 10 },
        { ...folder('/z'), name: 'Zulu', modified: 20 },
      ],
    },
  ])
  expect(
    rows.toSorted(getSortFunction('modified:desc')).map((row) => row.name)
  ).toEqual(['Zulu', 'Alpha'])
})
