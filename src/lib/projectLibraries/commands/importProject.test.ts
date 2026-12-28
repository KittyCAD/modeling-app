import { posix } from '@chainner/node-path'
import { captureLaunchDestination } from '@src/lib/projectLibraries/commands/createProject'
import { runCommand } from '@src/lib/commands/operation'
import { readProjectImport } from '@src/lib/projectLibraries/commands/importProject'
import { createImportProjectCommand } from '@src/lib/projectLibraries/commands/importProjectCommand'
import JSZip from 'jszip'
import { expect, test, vi } from 'vitest'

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

test('imports to a library using its create project operation', async () => {
  const library = {
    id: 'local',
    type: 'directory',
    title: 'Local Projects',
    path: '/local',
  }
  const createProject = vi.fn(async () => undefined)
  const progress = {
    success: vi.fn(),
    error: vi.fn(),
    update: vi.fn(),
    dismiss: vi.fn(),
  }
  const command = createImportProjectCommand({
    notifications: { loading: () => progress },
    getTargets: () => [{ library, createProject: { run: createProject } }],
  })

  await runCommand(command, {
    libraryId: library.id,
    source: {
      kind: 'folder',
      name: 'Bracket',
      files: [folderFile('main.kcl', 'x = 1\n')],
    },
  })

  expect(progress.success).toHaveBeenCalledExactlyOnceWith(
    'Imported "Bracket".'
  )
  expect(createProject).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ library })
  )
})

test('a local ZIP import and a pending URL launch cannot follow a library into another account', async () => {
  const library = {
    id: 'local',
    type: 'directory',
    title: 'Local',
    path: '/local',
  }
  const run = vi.fn(async () => undefined)
  let owner = 'alex'
  const getTargets = () => {
    const captured = owner
    return [
      {
        library,
        createProject: { run },
        isCurrentOwner: () => owner === captured,
      },
    ]
  }
  const progress = {
    success: vi.fn(),
    error: vi.fn(),
    update: vi.fn(),
    dismiss: vi.fn(),
  }
  const command = createImportProjectCommand({
    notifications: { loading: () => progress },
    getTargets,
  })
  const launch = captureLaunchDestination(getTargets)
  if (launch instanceof Error) throw launch
  const zip = new JSZip()
  zip.file('main.kcl', 'x = 1')
  const file = new File(
    [await zip.generateAsync({ type: 'arraybuffer' })],
    'part.zip'
  )
  const read = file.arrayBuffer.bind(file)
  vi.spyOn(file, 'arrayBuffer').mockImplementation(async () => {
    owner = 'sam'
    return read()
  })
  await runCommand(command, {
    libraryId: library.id,
    source: { kind: 'zip', name: file.name, file },
  })
  expect(progress.error).toHaveBeenCalledWith(
    'The selected project library is no longer available.'
  )
  expect(launch()).toBeInstanceOf(Error)
  expect(run).not.toHaveBeenCalled()
})
