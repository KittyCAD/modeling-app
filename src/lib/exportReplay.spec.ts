import { posix } from 'node:path'
import { signal } from '@preact/signals-core'
import { captureExportReplay } from '@src/lib/exportReplay'
import fsZds from '@src/lib/fs-zds'
import * as desktop from '@src/lib/isDesktop'
import { fingerprintFileScene } from '@src/lib/kcl/scene/fileSceneCache'
import type { ProjectStorage } from '@src/lib/projectSession/storage'
import {
  buildTheWorldAndNoEngineConnection,
  createProjectForTest,
} from '@src/unitTestUtils'
import { expect, it, onTestFinished, vi } from 'vitest'

it('captures the submitted editor and unsaved imported KCL with binary CAD files', async () => {
  const world = await buildTheWorldAndNoEngineConnection()
  const { kclManager, rustContext } = world
  const currentCode =
    'import height from "dimensions.kcl"\nimport "body.step"\nimport "preview.gltf"\n'
  const body = new Uint8Array([4, 17, 229])
  const gltf = new TextEncoder().encode('{"buffers":[{"uri":"preview.bin"}]}')
  const buffer = new Uint8Array([251, 23, 18])
  const relative = vi
    .spyOn(fsZds, 'relative')
    .mockImplementation(posix.relative)
  const resolve = vi.spyOn(fsZds, 'resolve').mockImplementation(posix.resolve)
  const dirname = vi.spyOn(fsZds, 'dirname').mockImplementation(posix.dirname)
  const join = vi.spyOn(fsZds, 'join').mockImplementation(posix.join)
  const readFile = vi
    .spyOn(kclManager.systemDeps.fileOperations, 'readFile')
    .mockImplementation(async (path) => {
      if (path === '/project/preview.gltf') return gltf
      if (path === '/project/preview.bin') return buffer
      return body
    })
  kclManager.path = '/project/main.kcl'
  kclManager.systemDeps.project = signal(createProjectForTest('/project'))
  try {
    await rustContext.sendOpenProject(kclManager.path, [
      { id: 0, path: '/project/main.kcl', text: 'answer = 1' },
      { id: 1, path: '/project/dimensions.kcl', text: 'export height = 5mm' },
    ])
    kclManager.updateCodeEditor(currentCode, {
      shouldExecute: false,
      shouldWriteToDisk: false,
    })
    const capturing = captureExportReplay(kclManager)
    kclManager.updateCodeEditor('answer = 2', {
      shouldExecute: false,
      shouldWriteToDisk: false,
    })
    const { sources } = await capturing
    const decoder = new TextDecoder()
    expect(sources.src).toBe('/project/main.kcl')
    expect(decoder.decode(sources.files.get(sources.src))).toBe(currentCode)
    expect(decoder.decode(sources.files.get('/project/dimensions.kcl'))).toBe(
      'export height = 5mm'
    )
    expect(sources.files.get('/project/body.step')).toEqual(body)
    expect(sources.files.get('/project/preview.bin')).toEqual(buffer)
    expect(readFile.mock.calls).toEqual([
      ['/project/body.step'],
      ['/project/preview.gltf'],
      ['/project/preview.bin'],
    ])
  } finally {
    relative.mockRestore()
    resolve.mockRestore()
    dirname.mockRestore()
    join.mockRestore()
    readFile.mockRestore()
    kclManager.close()
    rustContext.destroy()
    world.commandBarActor.stop()
    world.settingsActor.stop()
    world.machineManager.stop()
  }
})

async function desktopReplayFixture(isDesktop: boolean) {
  const world = await buildTheWorldAndNoEngineConnection()
  const { kclManager, rustContext } = world
  const spies = [
    vi.spyOn(fsZds, 'relative').mockImplementation(posix.relative),
    vi.spyOn(fsZds, 'resolve').mockImplementation(posix.resolve),
    vi.spyOn(fsZds, 'dirname').mockImplementation(posix.dirname),
    vi.spyOn(fsZds, 'join').mockImplementation(posix.join),
    vi.spyOn(desktop, 'isDesktop').mockReturnValue(isDesktop),
  ]
  const readFile = vi.spyOn(kclManager.systemDeps.fileOperations, 'readFile')
  onTestFinished(() => {
    for (const spy of [...spies, readFile]) {
      spy.mockRestore()
    }
    kclManager.close()
    rustContext.destroy()
    world.commandBarActor.stop()
    world.settingsActor.stop()
    world.machineManager.stop()
  })
  kclManager.path = '/workspace/project/main.kcl'
  kclManager.systemDeps.project = signal(
    createProjectForTest('/workspace/project')
  )
  return { ...world, readFile }
}

it('keys each scene by its entry file and all transitive imports', async () => {
  const { kclManager, rustContext } = await desktopReplayFixture(false)
  const root = '/workspace/project'
  const fingerprint = async (filename: string, height: number) => {
    const sources = [
      {
        path: `${root}/main.kcl`,
        text: 'import height from "module.kcl"\nresult = height',
      },
      {
        path: `${root}/module.kcl`,
        text: 'import height from "dimensions.kcl"\nexport value = height',
      },
      { path: `${root}/dimensions.kcl`, text: `export height = ${height}mm` },
      { path: `${root}/unrelated.kcl`, text: 'other = 1' },
    ]
    const path = `${root}/${filename}`
    kclManager.path = path
    await rustContext.sendOpenProject(
      path,
      sources.map((file, id) => ({ ...file, id }))
    )
    kclManager.updateCodeEditor(
      sources.find((file) => file.path === path)!.text,
      {
        shouldExecute: false,
        shouldWriteToDisk: false,
      }
    )
    return fingerprintFileScene(kclManager)
  }

  const entry = await fingerprint('main.kcl', 5)
  const imported = await fingerprint('dimensions.kcl', 5)
  const unrelated = await fingerprint('unrelated.kcl', 5)
  expect(entry).not.toBe(imported)
  expect(await fingerprint('main.kcl', 5)).toBe(entry)
  expect(await fingerprint('dimensions.kcl', 6)).not.toBe(imported)
  expect(await fingerprint('main.kcl', 6)).not.toBe(entry)
  expect(await fingerprint('unrelated.kcl', 6)).toBe(unrelated)
})

it('captures a parent-relative CAD import from a nested module for desktop export', async () => {
  const { kclManager, rustContext, readFile } = await desktopReplayFixture(true)
  const code = '@settings(kclVersion = 3.0)\nimport "./cad/main.kcl" as cad'
  const module = `@settings(kclVersion = 3.0)
import "../../inputs/part.step" as part
import "../../inputs/preview.gltf" as preview`
  const body = new Uint8Array([4, 17, 229])
  const gltf = new TextEncoder().encode(
    '{"buffers":[{"uri":"../buffers/preview.bin"}]}'
  )
  const buffer = new Uint8Array([251, 23, 18])
  readFile.mockImplementation(async (path) => {
    if (path === '/workspace/inputs/part.step') {
      return body
    }
    if (path === '/workspace/inputs/preview.gltf') {
      return gltf
    }
    if (path === '/workspace/buffers/preview.bin') {
      return buffer
    }
    return Promise.reject(new Error(`Unexpected file read: ${path}`))
  })
  await rustContext.sendOpenProject(kclManager.path, [
    { id: 0, path: kclManager.path, text: code },
    { id: 1, path: '/workspace/project/cad/main.kcl', text: module },
  ])
  kclManager.updateCodeEditor(code, {
    shouldExecute: false,
    shouldWriteToDisk: false,
  })

  const { sources } = await captureExportReplay(kclManager)
  expect(sources.src).toBe('/workspace/project/main.kcl')
  expect(sources.files.get('/workspace/inputs/part.step')).toEqual(body)
  expect(sources.files.get('/workspace/inputs/preview.gltf')).toEqual(gltf)
  expect(sources.files.get('/workspace/buffers/preview.bin')).toEqual(buffer)
  expect(readFile.mock.calls).toEqual([
    ['/workspace/inputs/part.step'],
    ['/workspace/inputs/preview.gltf'],
    ['/workspace/buffers/preview.bin'],
  ])
})

it.each([
  { name: 'browser', desktop: false, uri: '../inputs/part.step' },
  {
    name: 'cloud project',
    desktop: true,
    uri: '../inputs/part.step',
    snapshotPath: '/workspace/project/main.kcl',
  },
  {
    name: 'cloud dependency',
    desktop: true,
    uri: '../inputs/part.step',
    snapshotPath: '/workspace/inputs/part.step',
  },
  { name: 'absolute path', desktop: true, uri: '/workspace/project/part.step' },
  { name: 'URI', desktop: true, uri: 'https://example.com/part.step' },
])(
  'rejects an unauthorized CAD import for $name',
  async ({ desktop, uri, snapshotPath }) => {
    const { kclManager, readFile } = await desktopReplayFixture(desktop)
    if (snapshotPath) {
      const storageFor = (path: string) =>
        ({
          externalChanges: snapshotPath.startsWith(path) ? 'snapshot' : 'files',
          writeAvailability: signal({ writable: true as const }),
        }) as ProjectStorage
      kclManager.systemDeps.projectSession = {
        storageFor,
        editorChanged: vi.fn(),
        writeThumbnail: vi.fn(),
      }
    }
    kclManager.updateCodeEditor(
      `@settings(kclVersion = 3.0)\nimport "${uri}" as part`,
      { shouldExecute: false, shouldWriteToDisk: false }
    )
    await expect(captureExportReplay(kclManager)).rejects.toThrow(
      desktop && !snapshotPath
        ? 'must use a relative path'
        : 'outside the export project'
    )
    expect(readFile).not.toHaveBeenCalled()
  }
)
