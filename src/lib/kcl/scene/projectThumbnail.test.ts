import { posix } from 'node:path'
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'
import { createTestKclScene } from '@src/lib/kcl/testFixtures'
import type { Project } from '@src/lib/projectSession/next/types'
import { createProjectThumbnail } from '@src/lib/screenshot'
import { SceneExecutionEvents } from '@src/lib/kcl/scene/execution'
import {
  type ProjectThumbnailState,
  trackProjectThumbnail,
} from '@src/lib/kcl/scene/projectThumbnail'
import fsZds from '@src/lib/fs-zds'

vi.mock('@src/lib/screenshot', () => ({ createProjectThumbnail: vi.fn() }))

const root = '/bracket'
const entrypoint = '/bracket/design.kcl'
const main = { path: '/bracket/main.kcl', name: 'main.kcl', children: null }
const project: Project = {
  contents: {
    path: root,
    name: 'bracket',
    children: [main, { path: entrypoint, name: 'design.kcl', children: null }],
  },
  metadata: {
    title: 'Bracket',
    readWriteAccess: true,
    defaultFile: 'design.kcl',
  },
}
const captureThumbnail = vi.mocked(createProjectThumbnail)

beforeEach(() => {
  captureThumbnail.mockReset()
  vi.spyOn(fsZds, 'join').mockImplementation((...parts) => posix.join(...parts))
  vi.spyOn(fsZds, 'extname').mockImplementation((path) => posix.extname(path))
})

function trackScene(
  state: ProjectThumbnailState,
  source = () => entrypoint,
  opening = project
) {
  const scene = createTestKclScene('streamed', {
    snapshotForThumbnail: async () => null,
  })
  let selected = { code: '', adopted: false }
  const stop = trackProjectThumbnail(
    scene,
    () => opening,
    () => ({ path: source(), ...selected }),
    testFileOperations,
    () => undefined,
    state
  )
  onTestFinished(stop)
  const finish = (
    code: string,
    { successful = true, liveCode = code, adopted = false } = {}
  ) => {
    selected = { code: liveCode, adopted }
    const src = source()
    scene.runtime.sources.value = {
      src,
      files: new Map([[src, new TextEncoder().encode(code)]]),
    }
    scene.runtime.executionRevision.value++
    scene.runtime.events.dispatchEvent(
      new CustomEvent(SceneExecutionEvents.ExecutionDone, {
        detail: { successful, hasErrors: !successful, isInterrupted: false },
      })
    )
  }
  return { scene, finish, stop }
}

it('only publishes a successful entrypoint frame while its scene is current', () => {
  let source = main.path
  const { scene, finish, stop } = trackScene({}, () => source)
  finish('part = 2')
  source = entrypoint
  finish('part =', { successful: false })
  expect(captureThumbnail).not.toHaveBeenCalled()
  const cancel = vi.fn()
  captureThumbnail.mockReturnValueOnce(cancel)
  finish('part = 2')
  const [capture] = captureThumbnail.mock.calls[0]
  expect(capture.projectDirectoryWithoutEndingSlash).toBe(root)
  expect(capture.isCurrent()).toBe(true)
  scene.runtime.executionRevision.value++
  expect(capture.isCurrent()).toBe(false)
  stop()
  expect(cancel).toHaveBeenCalled()
  finish('part = 3')
  expect(captureThumbnail).toHaveBeenCalledOnce()
})

it('captures a fallback KCL file and discards its pending preview when main.kcl appears', () => {
  const part = {
    path: '/bracket/parts/part.KCL',
    name: 'part.KCL',
    children: null,
  }
  const opening: Project = {
    contents: {
      ...project.contents,
      children: [{ path: '/bracket/parts', name: 'parts', children: [part] }],
    },
    metadata: { ...project.metadata, defaultFile: 'missing.kcl' },
  }
  const { finish } = trackScene({}, () => part.path, opening)
  finish('part = 2')
  expect(captureThumbnail).toHaveBeenCalledOnce()
  const [capture] = captureThumbnail.mock.calls[0]
  expect(capture.isCurrent()).toBe(true)

  opening.contents.children.push(main)
  expect(capture.isCurrent()).toBe(false)
})

it('keeps cloud snapshot adoption from publishing a preview and accepts a later edit', () => {
  const { finish } = trackScene({})
  finish('part = 2', { adopted: true })
  finish('part = 2')
  finish('part = 2', { liveCode: 'part = 3' })
  expect(captureThumbnail).not.toHaveBeenCalled()

  finish('part = 3')
  expect(captureThumbnail).toHaveBeenCalledOnce()
})

it('captures the first local edit after reopening an adopted cloud model', () => {
  const first = trackScene({})
  first.finish('body = 1')
  const [capture] = captureThumbnail.mock.calls[0]
  capture.onWrite?.('written')
  first.stop()
  captureThumbnail.mockClear()

  const reopened = trackScene({})
  reopened.finish('body = 1', { adopted: true })
  expect(captureThumbnail).not.toHaveBeenCalled()
  reopened.finish('body = 2')
  expect(captureThumbnail).toHaveBeenCalledOnce()
  expect(captureThumbnail.mock.calls[0][0].isCurrent()).toBe(true)
  reopened.stop()
})

it('skips unchanged source after a write even when the scene is replaced', () => {
  const state: ProjectThumbnailState = {}
  const original = trackScene(state)
  original.finish('part = 2')
  const [capture] = captureThumbnail.mock.calls[0]
  capture.onWrite?.('writing')
  capture.onWrite?.('written')

  original.finish('part = 2')
  original.stop()
  const replacement = trackScene(state)
  replacement.finish('part = 2')
  expect(captureThumbnail).toHaveBeenCalledOnce()

  replacement.finish('part = 3')
  expect(captureThumbnail).toHaveBeenCalledTimes(2)
})

it('retries a canceled capture and supersedes a write already in progress', () => {
  const { finish } = trackScene({})
  finish('part = 2')
  const [first] = captureThumbnail.mock.calls[0]
  first.onWrite?.('writing')
  first.onWrite?.('written')

  finish('part = 3')
  finish('part = 3')
  expect(captureThumbnail).toHaveBeenCalledTimes(3)
  captureThumbnail.mock.calls[2][0].onWrite?.('writing')

  finish('part = 2')
  expect(captureThumbnail).toHaveBeenCalledTimes(4)
})
