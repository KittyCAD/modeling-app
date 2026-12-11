import { posix } from 'node:path'
import { initialiseWasmNode } from '@src/lang/wasmUtilsNode'
import fsZds from '@src/lib/fs-zds'
import { evaluateVariables } from '@src/lib/kcl/execution/runtime'
import { createTestKclExecutionSettings } from '@src/lib/kcl/scene/executionSettingsTestUtils'
import { createSettings } from '@src/lib/settings/initialSettings'
import { type StepConversion, stepConversions } from '@src/lib/stepConversion'
import {
  importStepConversionToMain,
  saveStepConversionResult,
} from '@src/lib/stepConversionResult'
import type { ProjectSessionService } from '@src/registry/contracts/projectSession'
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'

let wasm: Awaited<ReturnType<typeof initialiseWasmNode>>
beforeAll(async () => {
  wasm = await initialiseWasmNode()
})
beforeEach(() => {
  vi.spyOn(fsZds, 'join').mockImplementation((...paths) => posix.join(...paths))
  vi.spyOn(fsZds, 'dirname').mockImplementation((path) => posix.dirname(path))
  vi.spyOn(fsZds, 'relative').mockImplementation((from, to) =>
    posix.relative(from, to)
  )
})
afterEach(() => vi.restoreAllMocks())

const main = '/project/main.kcl'
const initial =
  '@settings(kclVersion = 3.0)\n// Keep this spacing and my change.\nconvertedWasher   = 9\n'
const generated = [
  '@settings(kclVersion = 3.0)',
  'import thickness from "dimensions.kcl"',
  'profile = sketch(on = XY) {',
  '  circle(start = [var 10mm, var 0mm], center = [var 0mm, var 0mm])',
  '}',
  'extrude(region(point = [0mm, 0mm], sketch = profile), length = thickness)',
].join('\n')

function fixture() {
  const job: StepConversion = {
    id: crypto.randomUUID(),
    ownerId: 'user',
    projectPath: '/project',
    source: new File(['shape'], 'washer.step'),
    status: 'completed',
    attempts: 1,
    files: {
      'main.kcl': generated,
      'dimensions.kcl': 'export thickness = 4mm',
    },
  }
  const records = [job]
  vi.spyOn(stepConversions, 'getSnapshot').mockImplementation(() => records)
  const savePath = vi
    .spyOn(stepConversions, 'savePath')
    .mockImplementation(async (_id, path) => {
      records[0] = { ...records[0], savedPath: path }
    })
  const disk = new Map<string, string>([[main, 'old = 1']])
  const editor = {
    path: main,
    wasmInstancePromise: Promise.resolve(wasm),
    code: initial,
    updateCodeEditor: vi.fn((code: string) => {
      editor.code = code
    }),
    flushWriteToFile: vi.fn(async () => {
      disk.set(main, editor.code)
      return true
    }),
  }
  const project = {
    path: '/project',
    executingPath: main,
    executingEditor: { peek: () => editor },
    modelingReady: Promise.resolve(),
    reloadFilesFromStorage: vi.fn(async () => {}),
  }
  const operations = {
    createDirectory: vi.fn(async () => {}),
    exists: vi.fn(async (path: string) => disk.has(path)),
    createFile: vi.fn(async (path: string, code: string) => {
      if (disk.has(path)) {
        throw new Error('already exists')
      }
      disk.set(path, code)
    }),
  }
  const storage = {
    batch: async <T>(
      _root: string,
      run: (ops: typeof operations) => Promise<T>
    ) => run(operations),
    writeAvailability: { peek: () => ({ writable: true }) },
  }
  let currentProject: typeof project | undefined = project
  const session = {
    getProject: () => currentProject,
    openFile: vi.fn(async () => {
      currentProject = project
    }),
    storageFor: () => storage,
  }
  return {
    job,
    disk,
    editor,
    project,
    records,
    savePath,
    operations,
    session,
    api: session as unknown as ProjectSessionService,
    leaveProject: () => {
      currentProject = undefined
    },
  }
}

test('preserves live root edits, imports the whole saved project, and executes its part as a solid', async () => {
  const { job, disk, editor, session, api, records, savePath } = fixture()
  await Promise.all([
    saveStepConversionResult(job, api),
    importStepConversionToMain(job, api),
    importStepConversionToMain(job, api),
  ])
  expect(savePath).toHaveBeenCalledTimes(1)
  expect(editor.updateCodeEditor).toHaveBeenCalledTimes(1)
  expect(session.openFile).not.toHaveBeenCalled()
  const result = records[0].savedPath
  if (!result) {
    return expect.fail('The converted project was not saved.')
  }
  const relative = posix.relative('/project', result)
  expect(editor.code).toBe(
    initial +
      '\nimport "' +
      relative +
      '" as convertedWasher2\nconvertedWasher2\n'
  )
  expect(disk.get(main)).toBe(editor.code)
  const files = new Map(
    Array.from(disk, ([path, code]) => [path, new TextEncoder().encode(code)])
  )
  const code = `${editor.code}testedResult = convertedWasher2\n`
  files.set(main, new TextEncoder().encode(code))
  const settings = createTestKclExecutionSettings(() => createSettings())
  const outcome = await evaluateVariables(
    { src: main, files },
    Promise.resolve(wasm),
    settings.configuration.peek(),
    new AbortController().signal
  )
  if (outcome instanceof Error) {
    return expect.fail(outcome.message)
  }
  expect(outcome.variables.testedResult).toMatchObject({ type: 'Solid' })
})

test('opens the original project and reuses edited saved source files', async () => {
  const { job, api, session, disk, leaveProject, editor } = fixture()
  const entrypoint = await saveStepConversionResult(job, api)
  disk.set(entrypoint, '// my edited part')
  leaveProject()
  await importStepConversionToMain(job, api)
  expect(session.openFile).toHaveBeenCalledWith(main, {
    projectPath: job.projectPath,
  })
  expect(disk.get(entrypoint)).toBe('// my edited part')
  expect(editor.code).toContain(posix.relative(job.projectPath, entrypoint))
})

test('blocks unverified, missing, outside, and self imports without modifying main.kcl', async () => {
  const { job, api, editor } = fixture()
  for (const savedPath of [
    main,
    '/project/parts/../main.kcl',
    '/outside/main.kcl',
    '/project/missing/main.kcl',
  ]) {
    await expect(
      importStepConversionToMain({ ...job, savedPath }, api)
    ).rejects.toThrow()
  }
  await expect(
    importStepConversionToMain({ ...job, status: 'running' }, api)
  ).rejects.toThrow()
  expect(editor.code).toBe(initial)
  expect(editor.updateCodeEditor).not.toHaveBeenCalled()
})

test('respects an existing use of the saved module and instantiates a bare import only once', async () => {
  const { job, api, editor } = fixture()
  const path = await saveStepConversionResult(job, api)
  const declaration = `import "./${posix.relative('/project', path)}" as existing\n`
  const placement = `${declaration}placed = existing |> translate(x = 12mm)\n`
  editor.code = placement
  await importStepConversionToMain(job, api)
  expect(editor.code).toBe(placement)
  editor.code = declaration
  await importStepConversionToMain(job, api)
  await importStepConversionToMain(job, api)
  expect(editor.code).toBe(`${declaration}\nexisting\n`)
  expect(editor.updateCodeEditor).toHaveBeenCalledTimes(1)
})

test('leaves the root alone when navigation changes during model preparation', async () => {
  const { job, api, project, editor, leaveProject } = fixture()
  project.reloadFilesFromStorage.mockImplementationOnce(async () =>
    leaveProject()
  )
  await expect(importStepConversionToMain(job, api)).rejects.toThrow('changed')
  expect(editor.updateCodeEditor).not.toHaveBeenCalled()
})

test('does not write a partial result or duplicate the import when saving main.kcl fails', async () => {
  const { job, api, editor, operations } = fixture()
  operations.createFile.mockRejectedValueOnce(new Error('disk full'))
  await expect(importStepConversionToMain(job, api)).rejects.toThrow(
    'disk full'
  )
  expect(editor.code).toBe(initial)
  editor.flushWriteToFile.mockResolvedValueOnce(false)
  await expect(importStepConversionToMain(job, api)).rejects.toThrow('save')
  await importStepConversionToMain(job, api)
  expect(editor.updateCodeEditor).toHaveBeenCalledTimes(1)
  expect(editor.flushWriteToFile).toHaveBeenCalledTimes(2)
})
