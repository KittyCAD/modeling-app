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
      getHomeProjectEntries: () => [{ id, projectPath: path }],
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
      getHomeProjectEntries: () => [],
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

describe('native Edit menu project rename', () => {
  test.each([
    ['/__zoo_cloud__/cloud-id', 'cloud:cloud-id', 'cloud-id'],
    ['/projects/bracket', 'local:/projects/bracket', 'bracket'],
  ])('selects %s by stable ID', (path, id, name) => {
    const send = vi.fn()
    const currentProject = { path, name, title: 'Bracket' }
    const callback = modelingMenuCallbackMostActions({
      currentProject,
      commandBarActor: { send },
      settingsActor: {
        getSnapshot: () => ({ context: { currentProject } }),
      },
      getHomeProjectEntries: () => [
        { id: 'wrong-library', projectPath: `/other/${name}`, name },
        { id, projectPath: path, name },
      ],
    } as unknown as Parameters<typeof modelingMenuCallbackMostActions>[0])

    callback({ menuLabel: 'Edit.Rename project' })

    expect(send).toHaveBeenCalledWith({
      type: 'Find and select command',
      data: {
        groupId: 'projects',
        name: 'Rename project',
        argDefaultValues: { oldName: id },
      },
    })
  })

  test.each([{ path: '/projects/bracket', name: 'bracket' }, undefined])(
    'opens the picker without a matching project (%j)',
    (currentProject) => {
      const send = vi.fn()
      const callback = modelingMenuCallbackMostActions({
        currentProject,
        commandBarActor: { send },
        settingsActor: {
          getSnapshot: () => ({
            context: { currentProject: { name: 'stale-project' } },
          }),
        },
        getHomeProjectEntries: () => [],
      } as unknown as Parameters<typeof modelingMenuCallbackMostActions>[0])

      callback({ menuLabel: 'Edit.Rename project' })

      expect(send).toHaveBeenCalledWith({
        type: 'Find and select command',
        data: {
          groupId: 'projects',
          name: 'Rename project',
          argDefaultValues: undefined,
        },
      })
    }
  )
})
