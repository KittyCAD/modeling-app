import { modelingMenuCallbackMostActions } from '@src/menu/register'
import { describe, expect, test, vi } from 'vitest'

vi.mock('@src/lib/utils', () => ({ activeFocusIsInput: () => false }))

describe('native File menu project duplication', () => {
  test.each([
    ['/__zoo_cloud__/cloud-id', 'cloud:cloud-id'],
    ['/projects/bracket', 'local:/projects/bracket'],
  ])('opens the library picker for the project at %s', (path, id) => {
    const send = vi.fn()
    const duplicateProject = vi.fn(async () => ({ path: '/wrong-copy' }))
    const callback = modelingMenuCallbackMostActions({
      currentProject: { path, name: 'bracket', title: 'Bracket' },
      commandBarActor: { send },
      getProjectCatalogEntries: () => [{ id, projectPath: path }],
      projectOperations: { duplicateProject },
      projectSession: { openFile: vi.fn() },
    } as unknown as Parameters<typeof modelingMenuCallbackMostActions>[0])

    callback({ menuLabel: 'File.Duplicate project' })

    expect(send).toHaveBeenCalledWith({
      type: 'Find and select command',
      data: {
        groupId: 'projects',
        name: 'Duplicate project',
        argDefaultValues: { project: id },
      },
    })
    expect(duplicateProject).not.toHaveBeenCalled()
  })

  test('opens the project picker while the current project is still being discovered', () => {
    const send = vi.fn()
    const callback = modelingMenuCallbackMostActions({
      currentProject: { path: '/projects/bracket', name: 'bracket' },
      commandBarActor: { send },
      getProjectCatalogEntries: () => [],
    } as unknown as Parameters<typeof modelingMenuCallbackMostActions>[0])

    callback({ menuLabel: 'File.Duplicate project' })

    expect(send).toHaveBeenCalledWith({
      type: 'Find and select command',
      data: {
        groupId: 'projects',
        name: 'Duplicate project',
        argDefaultValues: undefined,
      },
    })
  })
})

test('native project commands select the mounted cloud ID even when a local folder shares its name', () => {
  const send = vi.fn()
  const currentProject = { path: '/__zoo_cloud__/cloud-id', name: 'cloud-id' }
  const callback = modelingMenuCallbackMostActions({
    currentProject,
    commandBarActor: { send },
    settingsActor: { getSnapshot: () => ({ context: { currentProject } }) },
    getProjectCatalogEntries: () => [
      {
        id: 'local:/projects/cloud-id',
        localProjectPath: '/projects/cloud-id',
        name: 'cloud-id',
      },
      {
        id: 'cloud:cloud-id',
        projectPath: currentProject.path,
        name: 'cloud-id',
      },
    ],
  } as unknown as Parameters<typeof modelingMenuCallbackMostActions>[0])

  callback({ menuLabel: 'Edit.Rename project' })

  expect(send).toHaveBeenCalledExactlyOnceWith({
    type: 'Find and select command',
    data: {
      groupId: 'projects',
      name: 'Rename project',
      argDefaultValues: { oldName: 'cloud:cloud-id' },
    },
  })

  callback({ menuLabel: 'Edit.Delete project' })
  expect(send).toHaveBeenLastCalledWith({
    type: 'Find and select command',
    data: {
      groupId: 'projects',
      name: 'Delete project',
      argDefaultValues: { name: 'cloud:cloud-id' },
    },
  })
  callback({ menuLabel: 'File.Add file to project' })
  expect(send).toHaveBeenLastCalledWith({
    type: 'Find and select command',
    data: {
      groupId: 'application',
      name: 'add-kcl-file-to-project',
      argDefaultValues: {
        method: 'existingProject',
        projectName: 'cloud:cloud-id',
      },
    },
  })
})
