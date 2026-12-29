import {
  CLOUD_PROJECT_LIBRARY_TYPE,
  DIRECTORY_PROJECT_LIBRARY_TYPE,
} from '@src/lib/projectLibraries'
import {
  cloneOpenedProjectToCloudLibrary,
  updateProjectTitleForPublication,
} from '@src/lib/cloudProjects/cloneOpenedProjectToCloudLibrary'
import type { ProjectCatalogEntry } from '@src/lib/projectLibraries/registry/catalog'
import type { HomeProjectDuplicateToLibraryTarget } from '@src/lib/homeProjects/registry/contract'
import { expect, test, vi } from 'vitest'

const source: ProjectCatalogEntry = Object.freeze({
  id: 'local:example',
  source: 'local',
  status: 'local',
  name: 'example',
  title: 'Original example',
  localProjectPath: '/projects/example',
  readWriteAccess: true,
})
const cloudTarget: HomeProjectDuplicateToLibraryTarget = {
  library: {
    id: 'personal-cloud',
    title: 'Personal Cloud',
    path: '/cloud',
    type: CLOUD_PROJECT_LIBRARY_TYPE,
  },
  sourceLibrary: {
    id: 'directory',
    title: 'Local projects',
    path: '/projects',
    type: DIRECTORY_PROJECT_LIBRARY_TYPE,
  },
}

function setup() {
  return {
    actions: {
      getDuplicateToLibraryTargets: () => [cloudTarget],
      duplicateToLibrary: vi.fn(async () => ({
        address: { type: 'cloud' as const, projectId: 'example' },
        defaultFile: '/memory/working-copy/main.kcl',
        localProjectPath: '/memory/working-copy',
      })),
      canRename: () => true,
      rename: vi.fn(async () => {}),
    },
    entries: [source],
    projectPath: '/projects/example',
    title: 'Published example',
    navigate: vi.fn(async () => {}),
  }
}

test('clones and opens a cloud copy without retitling the source', async () => {
  const dependencies = setup()
  await expect(cloneOpenedProjectToCloudLibrary(dependencies)).resolves.toEqual(
    {
      defaultFile: '/memory/working-copy/main.kcl',
      projectPath: '/memory/working-copy',
    }
  )
  expect(dependencies.actions.duplicateToLibrary).toHaveBeenCalledWith(
    source,
    'personal-cloud',
    { title: 'Published example' }
  )
  expect(dependencies.actions.rename).not.toHaveBeenCalled()
  expect(source.title).toBe('Original example')
  expect(dependencies.navigate).toHaveBeenCalledWith('/project/example')
  expect(dependencies.actions.duplicateToLibrary).toHaveBeenCalledBefore(
    dependencies.navigate
  )
})

test('keeps the source open when cloning fails', async () => {
  const dependencies = setup()
  const failure = new Error('Upload failed')
  dependencies.actions.duplicateToLibrary.mockRejectedValue(failure)
  await expect(cloneOpenedProjectToCloudLibrary(dependencies)).resolves.toBe(
    failure
  )
  expect(dependencies.navigate).not.toHaveBeenCalled()
  expect(dependencies.actions.rename).not.toHaveBeenCalled()
})

test('updates only the open project title before publication', async () => {
  const dependencies = setup()
  dependencies.entries.unshift({
    ...source,
    id: 'other',
    localProjectPath: '/projects/other',
  })
  await expect(updateProjectTitleForPublication(dependencies)).resolves.toBe(
    true
  )
  expect(dependencies.actions.rename).toHaveBeenCalledExactlyOnceWith(
    source,
    'Published example',
    { notify: false }
  )
})

test('does not rename a project whose publication title is already saved', async () => {
  const dependencies = { ...setup(), title: 'Original example' }
  await expect(updateProjectTitleForPublication(dependencies)).resolves.toBe(
    true
  )
  expect(dependencies.actions.rename).not.toHaveBeenCalled()
})

test('reports an unavailable rename rather than publishing with an unsaved title', async () => {
  const dependencies = setup()
  dependencies.actions.canRename = () => false
  await expect(
    updateProjectTitleForPublication(dependencies)
  ).resolves.toBeInstanceOf(Error)
  expect(dependencies.actions.rename).not.toHaveBeenCalled()
})
