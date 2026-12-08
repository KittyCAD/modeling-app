import { posix } from '@chainner/node-path'
import {
  IMPORT_PROJECT_COMMAND,
  readProjectImport,
} from '@src/lib/homeProjects/importProject'
import { createImportProjectCommand } from '@src/lib/homeProjects/importProjectCommand'
import type { MachineManager } from '@src/lib/MachineManager'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { commandBarMachine } from '@src/machines/commandBarMachine'
import JSZip from 'jszip'
import { expect, test, vi } from 'vitest'
import { createActor } from 'xstate'

function folderFile(path: string, bytes: string | Uint8Array<ArrayBuffer>) {
  const file = new File([bytes], posix.basename(path))
  Object.defineProperty(file, 'webkitRelativePath', {
    value: `Bracket/${path}`,
  })
  return file
}

test('imports the folder tree and TOML title, omitting ignored and source-control files', async () => {
  const secret = folderFile('.env', 'TOKEN=local')
  const readSecret = vi.spyOn(secret, 'arrayBuffer')
  const result = await readProjectImport({
    kind: 'folder',
    name: 'Bracket',
    files: [
      folderFile(
        'project.toml',
        'title = "Custom title"\ndefault_file = "parts/bracket.kcl"'
      ),
      folderFile('parts/bracket.kcl', ''),
      folderFile('.gitignore', '.env\ngenerated/\nparts/*.step\n'),
      folderFile('parts/.gitignore', '!asset.step\n'),
      folderFile('parts/asset.step', new Uint8Array([0, 255, 7])),
      folderFile('parts/ignored.step', ''),
      folderFile('.git/config', ''),
      folderFile('generated/.gitignore', '!output.step\n'),
      folderFile('generated/output.step', ''),
      secret,
    ],
  })
  expect(result).toMatchObject({
    title: 'Custom title',
    files: [
      { relativePath: 'project.toml' },
      { relativePath: 'parts/bracket.kcl' },
      { relativePath: '.gitignore' },
      { relativePath: 'parts/.gitignore' },
      { relativePath: 'parts/asset.step', data: new Uint8Array([0, 255, 7]) },
    ],
  })
  expect(readSecret).not.toHaveBeenCalled()
})

test('imports a folder without project.toml', async () => {
  await expect(
    readProjectImport({
      kind: 'folder',
      name: 'Bracket',
      files: [folderFile('parts/main.kcl', '')],
    })
  ).resolves.toMatchObject({
    title: 'Bracket',
    entrypointFilePath: 'parts/main.kcl',
    files: [{ relativePath: 'parts/main.kcl' }],
  })
})

test('excludes ignored files from the dropped project file limit', async () => {
  const fileEntry = (file: File, name = file.name) =>
    ({
      name,
      fullPath: `/Bracket/${name}`,
      isFile: true,
      file: (resolve: (file: File) => void) => resolve(file),
    }) as FileSystemFileEntry
  const ignored = new File([], 'ignored.tmp')
  const entries = [
    fileEntry(new File([], 'project.toml')),
    fileEntry(new File([], 'main.kcl')),
    fileEntry(new File(['*.tmp\n'], '.gitignore')),
    ...Array.from({ length: 10_001 }, (_, i) => fileEntry(ignored, `${i}.tmp`)),
  ]
  const entry = {
    fullPath: '/Bracket',
    createReader: () => ({
      readEntries: (resolve: (batch: FileSystemEntry[]) => void) =>
        resolve(entries.splice(0, 100)),
    }),
  } as FileSystemDirectoryEntry

  await expect(
    readProjectImport({ kind: 'directory-entry', name: 'Bracket', entry })
  ).resolves.toMatchObject({
    entrypointFilePath: 'main.kcl',
    files: [
      { relativePath: 'project.toml' },
      { relativePath: 'main.kcl' },
      { relativePath: '.gitignore' },
    ],
  })
})

test('strips the enclosing folder from a project ZIP', async () => {
  const toml = 'title = "Custom title"'
  const code = '@settings(kclVersion = 3.0)\n'
  const zip = new JSZip()
  zip.file('Bracket/project.toml', toml)
  zip.file('Bracket/main.kcl', code)
  const archive = await zip.generateAsync({ type: 'arraybuffer' })
  const file = new File([archive], 'Bracket.zip')
  const encode = new TextEncoder()

  await expect(
    readProjectImport({ kind: 'zip', name: file.name, file })
  ).resolves.toEqual({
    title: 'Custom title',
    entrypointFilePath: 'main.kcl',
    files: [
      { relativePath: 'project.toml', data: encode.encode(toml) },
      { relativePath: 'main.kcl', data: encode.encode(code) },
    ],
  })
})

test('keeps the reviewed directory library when the app reconnects', async () => {
  const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
  const local = {
    id: 'local',
    type: 'directory',
    title: 'Local Projects',
    path: '/local',
  }
  const cloud = {
    id: 'personal',
    type: 'cloud',
    title: 'Personal Cloud',
    path: '/personal',
  }
  const createProject = vi.fn(async () => undefined)
  const command = createImportProjectCommand({
    cloudAccount: () => 'account',
    getTargets: () => [
      {
        library: { ...local, id: 'create-only' },
        createProject: { run: createProject },
      },
      {
        library: cloud,
        createProject: {
          run: createProject,
          canImportProject: ({ offline }) => !offline,
        },
      },
      {
        library: local,
        createProject: { run: createProject, canImportProject: () => true },
      },
    ],
  })
  const actor = createActor(commandBarMachine, {
    input: {
      commands: [command],
      wasmInstancePromise: Promise.resolve({} as ModuleType),
      machineManager: {} as MachineManager,
    },
  }).start()
  try {
    actor.send({
      type: 'Find and select command',
      data: {
        ...IMPORT_PROJECT_COMMAND,
        argDefaultValues: {
          source: {
            kind: 'folder',
            name: 'Bracket',
            files: [folderFile('project.toml', ''), folderFile('main.kcl', '')],
          },
        },
      },
    })
    await vi.waitFor(() =>
      expect(actor.getSnapshot().matches('Review')).toBe(true)
    )
    const context = actor.getSnapshot().context
    expect(context.argumentsToSubmit.libraryId).toBe(local.id)
    online.mockReturnValue(true)
    actor.send({
      type: 'Submit command',
      output: { argumentsToSubmit: context.argumentsToSubmit },
    })
    await vi.waitFor(() =>
      expect(createProject).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ library: local })
      )
    )
  } finally {
    actor.stop()
    online.mockRestore()
  }
})
