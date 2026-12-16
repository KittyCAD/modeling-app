import * as samples from '@src/lib/kclSamples'
import '@src/lib/projectSession/next/testFeature'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, basename, extname, join } from 'node:path'
import editorsExtension from '@src/lib/editors/registry'
import { editorsService } from '@src/lib/editors/registry/contract'
import { testFileOperations as files } from '@src/lib/fileSystem/testScheduler'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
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
            dirname(join(root, entry.path)),
            {
              stem: basename(entry.path, extname(entry.path)),
              extension: extname(entry.path),
            },
            entry.contents
          )
        )
      ),
  }
  return { root, session, projects, editors, operations }
}

function requireValue<T>(value: T | Error): T {
  if (value instanceof Error) throw value
  return value
}

describe('session project imports', () => {
  it('uses the shared import form and opens a collision-safe copy in this project', async () => {
    const setupResult = await setup()
    const { root, session, editors } = setupResult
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
    await command.onSubmit({ source: 'local', files: source })
    expect(new TextDecoder().decode(await files.readFile(source))).toBe(
      '// imported text'
    )
    expect(
      editors.editors.value.map((editor) => editor.contents.value)
    ).toEqual(['// imported text'])
    const opened = editors.editors.value[0].src.value
    expect(opened).not.toBe(source)
    expect(
      session.project.value.contents.children.some(
        (file) => file.path === opened
      )
    ).toBe(true)
    expect(editors.areaGroups.value[0].editor).toBe(editors.editors.value[0])
  })

  it('opens the model wrapper in a fresh directory while preserving an existing model', async () => {
    const setupResult = await setup()
    const { root, session, editors } = setupResult
    await files.createUniqueDirectory(root, 'part')
    const existing = join(root, 'part', 'model.3dm')
    await files.writeFile(existing, 'original')
    const command = createSessionImportCommand(session, {
      ...setupResult,
      files,
    })
    const bytes = new Uint8Array([0, 255, 42])
    await command.onSubmit({
      source: 'local',
      files: new File([bytes], 'part.3DM'),
    })
    const editor = editors.editors.value[0]
    expect(editor.contents.value).toContain('import "model.3dm" as part')
    expect(
      new Uint8Array(
        await files.readFile(
          join(
            dirname(
              requireValue(
                editor.src.value ?? new Error('Missing model entrypoint')
              )
            ),
            'model.3dm'
          )
        )
      )
    ).toEqual(bytes)
    expect(new TextDecoder().decode(await files.readFile(existing))).toBe(
      'original'
    )
  })

  it('imports a sample into its own folder and opens the sample entrypoint', async () => {
    const setupResult = await setup()
    const { root, session, editors } = setupResult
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
    })
    await command.onSubmit({
      source: 'kcl-samples',
      sample: 'example/main.kcl',
    })
    expect(editors.editors.value[0].src.value).toBe(
      join(root, 'example/main.kcl')
    )
    expect(editors.editors.value[0].contents.value).toBe(
      '// example entrypoint'
    )
    expect(await files.readDirectory(root)).toEqual(['example'])
  })

  it('rejects importing into a read-only project without reading or writing the source', async () => {
    const setupResult = await setup(false)
    const command = createSessionImportCommand(setupResult.session, {
      ...setupResult,
      files,
    })
    const result = await command.onSubmit({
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
    const importResult = command.onSubmit({ source: 'local', files: source })
    await writeStarted.promise
    const replacement = projects.openProject({
      contents: { name: 'other', path: '/other', children: [] },
      metadata: { title: 'Other', readWriteAccess: true },
    })
    finish?.()
    await importResult
    expect(projects.currentSession.value).toBe(replacement)
    expect(replacement.project.value.contents.children).toEqual([])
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
