import { drawerProject } from '@src/lib/zookeeper/drawerProject'
import { createProjectForTest } from '@src/lib/projectTestUtils'
import type { FileMetadata, Project } from '@src/lib/project'
import { CLOUD_PROJECT_LIBRARY_TYPE } from '@src/lib/projectLibraries'
import { describe, expect, test } from 'vitest'

function metadata(modified: number): FileMetadata {
  return {
    accessed: null,
    created: null,
    modified,
    permission: null,
    size: 0,
    type: null,
  }
}

describe('drawerProject', () => {
  test('uses the newest child modified time for the active folder in the drawer', () => {
    const project = createProjectForTest('/projects/project', {
      name: 'project',
      title: 'Project',
      default_file: '/projects/project/main.kcl',
      metadata: metadata(10),
      kcl_file_count: 1,
      children: [
        {
          name: 'main.kcl',
          path: '/projects/project/main.kcl',
          metadata: metadata(50),
          children: null,
        },
      ],
    }) satisfies Project

    expect(drawerProject(project).modified).toBe(50)
  })

  test('marks cloud-type project snapshots as remote-deleting Home cards', () => {
    const project = createProjectForTest('/projects/project', {
      name: 'project',
      default_file: '/projects/project/main.kcl',
      metadata: metadata(10),
      kcl_file_count: 1,
      cloudProjectId: 'remote-123',
      libraryType: CLOUD_PROJECT_LIBRARY_TYPE,
    }) satisfies Project

    expect(drawerProject(project).deleteRemoteOnDelete).toBe(true)
  })
})
