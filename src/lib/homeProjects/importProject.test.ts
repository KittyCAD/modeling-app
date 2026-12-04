import { posix } from '@chainner/node-path'
import {
  IMPORT_PROJECT_COMMAND,
  projectImportSourceFromDrop,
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

test('requires project.toml at the root of the selected folder', async () => {
  await expect(
    readProjectImport({
      kind: 'folder',
      name: 'Bracket',
      files: [
        folderFile('parts/project.toml', ''),
        folderFile('parts/main.kcl', ''),
      ],
    })
  ).resolves.toEqual(new Error('The project folder must contain project.toml.'))
})

test('reviews a dropped project ZIP before importing to the specified cloud library', async () => {
  const zip = new JSZip()
  zip.file('Bracket/project.toml', 'title = "Custom title"')
  zip.file('Bracket/main.kcl', '')
  const archive = await zip.generateAsync({ type: 'arraybuffer' })
  const transfer = new DataTransfer()
  transfer.items.add(new File([archive], 'Bracket.zip'))
  const source = projectImportSourceFromDrop(transfer)
  expect(source).toMatchObject({ kind: 'zip', name: 'Bracket.zip' })

  const personal = {
    id: 'personal',
    type: 'cloud',
    title: 'Personal Cloud',
    path: '/personal',
  }
  const team = { id: 'team', type: 'cloud', title: 'Team', path: '/team' }
  const createProject = vi.fn(async () => undefined)
  const command = createImportProjectCommand({
    cloudAccount: () => 'account',
    getTargets: () =>
      [personal, team].map((library) => ({
        library,
        createProject: { run: createProject },
      })),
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
        argDefaultValues: { source, libraryId: team.id },
      },
    })
    await vi.waitFor(() =>
      expect(actor.getSnapshot().matches('Review')).toBe(true)
    )
    expect(createProject).not.toHaveBeenCalled()
    const { argumentsToSubmit } = actor.getSnapshot().context
    actor.send({ type: 'Submit command', output: { argumentsToSubmit } })
    await vi.waitFor(() =>
      expect(createProject).toHaveBeenCalledExactlyOnceWith({
        library: team,
        requestedProjectName: 'custom-title',
        requestedProjectTitle: 'Custom title',
        initialProject: {
          entrypointFilePath: 'main.kcl',
          files: [
            {
              requestedFileName: 'project.toml',
              requestedData: new TextEncoder().encode('title = "Custom title"'),
            },
            { requestedFileName: 'main.kcl', requestedData: new Uint8Array() },
          ],
        },
      })
    )
  } finally {
    actor.stop()
  }
})

test('keeps the reviewed directory library when the app reconnects', async () => {
  const platform = vi
    .spyOn(navigator, 'userAgent', 'get')
    .mockReturnValue('Electron')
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
    getTargets: () =>
      [cloud, local].map((library) => ({
        library,
        createProject: { run: createProject },
      })),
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
      data: IMPORT_PROJECT_COMMAND,
    })
    actor.send({
      type: 'Submit argument',
      data: {
        source: {
          kind: 'folder',
          name: 'Bracket',
          files: [
            folderFile('project.toml', 'default_file = "parts/bracket.kcl"'),
            folderFile('parts/bracket.kcl', ''),
          ],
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
        expect.objectContaining({
          library: local,
          initialProject: expect.objectContaining({
            entrypointFilePath: 'parts/bracket.kcl',
          }),
        })
      )
    )
  } finally {
    actor.stop()
    platform.mockRestore()
    online.mockRestore()
  }
})
