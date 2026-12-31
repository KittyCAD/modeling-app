import { runCommand } from '@src/lib/commands/operation'
import * as samples from '@src/lib/kclSamples'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import editorsExtension from '@src/lib/editors/registry'
import { editorsService } from '@src/lib/editors/registry/contract'
import { testFileOperations as files } from '@src/lib/fileSystem/testScheduler'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { readProjectImport } from '@src/lib/homeProjects/importProject'
import { createSessionArchive } from '@src/lib/projectSession/next/exportArchive'
import { createSessionImportCommand } from '@src/lib/projectSession/next/menuActions'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'
import JSZip from 'jszip'
import { provide, Registry } from 'plankton'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

beforeAll(async () => {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
})
const cleanups: (() => Promise<unknown>)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
  vi.restoreAllMocks()
})

async function setup(readWriteAccess = true) {
  const root = await mkdtemp(join(tmpdir(), 'project-menu-'))
  cleanups.push(() => rm(root, { recursive: true, force: true }))
  const registry = new Registry()
  cleanups.push(() => registry.dispose())
  await registry.configure([
    editorsExtension,
    provide(fileOperationsService, files),
  ])
  const editors = registry.required(editorsService)
  const projects = createProjectSessionService(files)
  const session = projects.openProject({
    contents: { name: 'part', path: root, children: [] },
    metadata: { title: 'My part', readWriteAccess },
  })
  // Real coordinated file creation, with the same collision policy as the shared
  // project writer. Its project.toml initialization is covered by that writer's tests.
  const operations = {
    writeFiles: async (
      root: string,
      entries: readonly { path: string; contents: string | Uint8Array }[]
    ) =>
      Promise.all(
        entries.map((entry) =>
          files.createUniqueFile(
            root,
            { stem: entry.path.replace(/\.kcl$/, ''), extension: '.kcl' },
            entry.contents
          )
        )
      ),
  }
  const openFile = vi.fn<(path: string) => void>()
  return {
    root,
    session,
    projects,
    editors,
    operations,
    openFile,
    destination: () => ({ tabId: 'source', openFile }),
  }
}

function requireValue<T>(value: T | Error): T {
  if (value instanceof Error) throw value
  return value
}

describe('session project imports', () => {
  it('uses the shared import form and opens a collision-safe copy in this project', async () => {
    const setupResult = await setup()
    const { root, session, openFile } = setupResult
    const source = join(root, 'incoming.kcl')
    await files.writeFile(source, '// imported text')
    const command = createSessionImportCommand(session, {
      ...setupResult,
      files,
    })
    expect(Object.keys(command.args ?? {})).toEqual([
      'source',
      'sample',
      'files',
    ])
    await runCommand(command, { source: 'local', files: source })
    expect(new TextDecoder().decode(await files.readFile(source))).toBe(
      '// imported text'
    )
    expect(openFile).toHaveBeenCalledOnce()
    const opened = openFile.mock.calls[0][0]
    expect(new TextDecoder().decode(await files.readFile(opened))).toBe(
      '// imported text'
    )
    expect(opened).not.toBe(source)
    expect(
      session.project.value.contents.children.some(
        (file) => file.path === opened
      )
    ).toBe(true)
  })

  it('imports a sample into its own folder and opens the sample entrypoint', async () => {
    const setupResult = await setup()
    const { root, session, openFile } = setupResult
    vi.spyOn(samples, 'downloadKclSample').mockResolvedValue({
      requestedProjectName: 'example',
      sample: samples.everyKclSample[0],
      initialProject: {
        entrypointFilePath: 'main.kcl',
        files: [
          {
            requestedFileName: 'main.kcl',
            requestedData: new TextEncoder().encode('// example entrypoint'),
          },
        ],
      },
    })
    const command = createSessionImportCommand(session, {
      ...setupResult,
      files,
      operations: {
        writeFiles: async (root, entries) => {
          const paths: string[] = []
          for (const entry of entries) {
            const path = join(root, entry.path)
            await files.writeFile(path, entry.contents)
            paths.push(path)
          }
          return paths
        },
      },
    })
    await runCommand(command, {
      source: 'kcl-samples',
      sample: 'example/main.kcl',
    })
    const entrypoint = join(root, 'example/main.kcl')
    expect(openFile).toHaveBeenCalledExactlyOnceWith(entrypoint)
    expect(new TextDecoder().decode(await files.readFile(entrypoint))).toBe(
      '// example entrypoint'
    )
    expect(await files.readDirectory(root)).toEqual(['example'])
  })

  it('keeps the imported file without navigating a different Tab in the same project', async () => {
    const setupResult = await setup()
    const { root, session, openFile, operations } = setupResult
    const source = join(root, 'incoming.kcl')
    await files.writeFile(source, '// imported')
    let tabId = 'source'
    const command = createSessionImportCommand(session, {
      ...setupResult,
      files,
      destination: () => ({ tabId, openFile }),
      operations: {
        writeFiles: async (directory, entries) => {
          tabId = 'other'
          return operations.writeFiles(directory, entries)
        },
      },
    })
    await runCommand(command, { source: 'local', files: source })
    expect(session.project.value.contents.children).toHaveLength(2)
    expect(openFile).not.toHaveBeenCalled()
  })

  it('rejects importing into a read-only project without reading or writing the source', async () => {
    const setupResult = await setup(false)
    const command = createSessionImportCommand(setupResult.session, {
      ...setupResult,
      files,
    })
    const result = await runCommand(command, {
      source: 'local',
      files: '/missing.kcl',
    })
    expect(result).toEqual(new Error('Project is read-only'))
    expect(await files.readDirectory(setupResult.root)).toEqual([])
  })

  it('does not publish an imported file or a view into a project selected during the write', async () => {
    const setupResult = await setup()
    const { root, projects, session, editors } = setupResult
    const source = join(root, 'incoming.kcl')
    await files.writeFile(source, '// source')
    let finish: (() => void) | undefined
    const writeStarted = Promise.withResolvers<undefined>()
    const release = new Promise<void>((resolve) => {
      finish = resolve
    })
    const command = createSessionImportCommand(session, {
      ...setupResult,
      files,
      operations: {
        writeFiles: async () => {
          writeStarted.resolve(undefined)
          await release
          return [join(root, 'copy.kcl')]
        },
      },
    })
    const importResult = runCommand(command, { source: 'local', files: source })
    await writeStarted.promise
    const replacement = projects.openProject({
      contents: { name: 'other', path: '/other', children: [] },
      metadata: { title: 'Other', readWriteAccess: true },
    })
    finish?.()
    await importResult
    expect(projects.currentSession.value).toBe(replacement)
    expect(replacement.project.value.contents.children).toEqual([])
    expect(setupResult.openFile).not.toHaveBeenCalled()
    expect(editors.areaGroups.value).toEqual([])
  })
})

it('exports all unsaved project documents, preserves binary bytes, and excludes another project', async () => {
  const { root, session, editors } = await setup()
  await files.writeFile(join(root, 'project.toml'), 'title = "My part"')
  await files.writeFile(join(root, 'main.kcl'), '// saved main')
  await files.writeFile(join(root, 'parameters.kcl'), '// saved parameters')
  await files.writeFile(join(root, 'model.stl'), new Uint8Array([0, 128, 255]))
  requireValue(editors.openEditor(join(root, 'main.kcl'), '// unsaved main'))
  requireValue(
    editors.openEditor(join(root, 'parameters.kcl'), '// unsaved parameters')
  )
  requireValue(editors.openEditor('/other/private.kcl', '// private'))
  requireValue(
    editors.openEditor(join(root, 'draft.kcl'), '// new unsaved file')
  )
  const archive = requireValue(
    await createSessionArchive(
      session,
      editors.editors.value,
      files,
      new Promise(() => {})
    )
  )
  expect(archive.fileName).toBe('My part.zip')
  const zip = await JSZip.loadAsync(archive.contents)
  expect(await zip.file('My part/main.kcl')?.async('string')).toBe(
    '// unsaved main'
  )
  expect(await zip.file('My part/parameters.kcl')?.async('string')).toBe(
    '// unsaved parameters'
  )
  expect(await zip.file('My part/model.stl')?.async('uint8array')).toEqual(
    new Uint8Array([0, 128, 255])
  )
  expect(await zip.file('My part/draft.kcl')?.async('string')).toBe(
    '// new unsaved file'
  )
  expect(Object.keys(zip.files).some((path) => path.includes('private'))).toBe(
    false
  )
})

it('round-trips local game source without the private repository or chat buffers', async () => {
  const { root, session, editors } = await setup()
  await files.writeFile(
    join(root, 'project.toml'),
    'default_workspace = "playground"'
  )
  await files.createDirectory(join(root, 'play'))
  await files.writeFile(join(root, 'play', 'game.ts'), 'start()')
  await files.createDirectory(join(root, '.zoo'))
  const privateDir = join(root, '.zoo', 'playground')
  await files.createDirectory(privateDir)
  await files.writeFile(join(privateDir, 'world.git'), 'private')
  requireValue(editors.openEditor(join(privateDir, 'chat.json'), 'private'))
  const archive = requireValue(
    await createSessionArchive(
      session,
      editors.editors.value,
      files,
      new Promise(() => {})
    )
  )
  const zip = await JSZip.loadAsync(archive.contents)
  expect(
    Object.keys(zip.files).some((path) => path.includes('.zoo/playground'))
  ).toBe(false)
  const file = new File([archive.contents], archive.fileName)
  await expect(
    readProjectImport({ kind: 'zip', name: file.name, file })
  ).resolves.toMatchObject({
    entrypointFilePath: '',
    files: expect.arrayContaining([
      {
        relativePath: 'play/game.ts',
        data: new TextEncoder().encode('start()'),
      },
    ]),
  })
})

it('preserves the original binary bytes after the file has been opened in a text editor', async () => {
  const { root, session, editors } = await setup()
  const bytes = new Uint8Array([0, 128, 255])
  await files.writeFile(join(root, 'project.toml'), 'title = "My part"')
  await files.writeFile(join(root, 'model.stl'), bytes)
  requireValue(
    editors.openEditor(join(root, 'model.stl'), new TextDecoder().decode(bytes))
  )
  const archive = requireValue(
    await createSessionArchive(
      session,
      editors.editors.value,
      files,
      new Promise(() => {})
    )
  )
  const zip = await JSZip.loadAsync(archive.contents)
  expect(await zip.file('My part/model.stl')?.async('uint8array')).toEqual(
    bytes
  )
})

it('reports edits to a binary text projection instead of exporting corrupted bytes', async () => {
  const { root, session, editors } = await setup()
  await files.writeFile(join(root, 'project.toml'), 'title = "My part"')
  await files.writeFile(join(root, 'model.stl'), new Uint8Array([0, 128, 255]))
  requireValue(editors.openEditor(join(root, 'model.stl'), 'edited text'))
  await expect(
    createSessionArchive(
      session,
      editors.editors.value,
      files,
      new Promise(() => {})
    )
  ).rejects.toThrow('Cannot export text edits to non-UTF-8 file: model.stl')
})
