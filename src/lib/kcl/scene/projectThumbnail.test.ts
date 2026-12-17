import { posix } from 'node:path'
import { expect, it, vi } from 'vitest'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'
import { createTestKclScene } from '@src/lib/kcl/testFixtures'
import { createProjectThumbnail } from '@src/lib/screenshot'
import { SceneExecutionEvents } from '@src/lib/kcl/scene/execution'
import { trackProjectThumbnail } from '@src/lib/kcl/scene/projectThumbnail'
import fsZds from '@src/lib/fs-zds'

vi.mock('@src/lib/screenshot', () => ({ createProjectThumbnail: vi.fn() }))

it('only publishes a successful entrypoint frame while its scene is current', () => {
  const scene = createTestKclScene('streamed', {
    snapshotForThumbnail: async () => null,
  })
  vi.spyOn(fsZds, 'join').mockImplementation((...parts) => posix.join(...parts))
  const root = '/bracket'
  const project = {
    contents: { path: root, name: 'bracket', children: [] },
    metadata: {
      title: 'Bracket',
      readWriteAccess: true,
      defaultFile: 'design.kcl',
    },
  }
  let source = '/bracket/main.kcl'
  const stop = trackProjectThumbnail(
    scene,
    () => project,
    () => source,
    testFileOperations,
    () => undefined
  )
  const finish = (successful: boolean) =>
    scene.runtime.events.dispatchEvent(
      new CustomEvent(SceneExecutionEvents.ExecutionDone, {
        detail: { successful },
      })
    )
  finish(true)
  source = '/bracket/design.kcl'
  finish(false)
  expect(createProjectThumbnail).not.toHaveBeenCalled()
  const cancel = vi.fn()
  vi.mocked(createProjectThumbnail).mockReturnValue(cancel)
  finish(true)
  const [capture] = vi.mocked(createProjectThumbnail).mock.calls[0]
  expect(capture.projectDirectoryWithoutEndingSlash).toBe(root)
  expect(capture.isCurrent()).toBe(true)
  scene.runtime.executionRevision.value++
  expect(capture.isCurrent()).toBe(false)
  stop()
  expect(cancel).toHaveBeenCalled()
  finish(true)
  expect(createProjectThumbnail).toHaveBeenCalledTimes(1)
})
