import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import nodePath from 'node:path'
import { signal } from '@preact/signals-core'
import { createFileOperationsScheduler } from '@src/lib/fileSystem/scheduler'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import nodeFileSystem from '@src/lib/fs-zds/nodefs'
import { createProjectReferenceCommands } from '@src/lib/zookeeper/projectReferenceCommands'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import type { HomeProjectEntry } from '@src/registry/contracts/homeProjects'

import { beforeAll, describe, expect, it, vi } from 'vitest'

const projectRoot = nodePath.resolve('/private/library/TRUCK')

const localProject: HomeProjectEntry = {
  id: 'local:/private/library/TRUCK',
  source: 'local',
  status: 'local',
  name: 'TRUCK',
  localProjectPath: projectRoot,
  readWriteAccess: true,
}
const cloudProject: HomeProjectEntry = {
  id: 'remote:cloud-123',
  source: 'remote',
  status: 'cloud-only',
  name: 'TRUCK cloud',
  remoteProjectId: 'cloud-123',
  readWriteAccess: true,
}

function makeSocket() {
  const sent: Record<string, unknown>[] = []
  const ws = {
    readyState: WebSocket.OPEN,
    send: (frame: string) => sent.push(JSON.parse(frame)),
  } as unknown as WebSocket
  return { sent, ws }
}

function fixture(
  options: {
    initialEntries?: HomeProjectEntry[]
    fileOperations?: FileOperationsRegistryService
    getApiToken?: () => string
    gitignoreFiles?: Record<string, string>
  } = {}
) {
  const entries = signal<readonly HomeProjectEntry[]>(
    options.initialEntries ?? [localProject, cloudProject]
  )
  const readFile = vi.fn(async (path: string) => {
    const ignoreRules = options.gitignoreFiles?.[path]
    if (ignoreRules !== undefined) {
      return new TextEncoder().encode(ignoreRules)
    }
    if (path === nodePath.join(projectRoot, 'main.kcl')) {
      return new TextEncoder().encode('wheel = circle(10)')
    }
    return new TextEncoder().encode('')
  })
  const readDirectory = vi.fn(
    async (path: string): Promise<readonly string[]> => {
      if (path === projectRoot) {
        return [
          'main.kcl',
          'project.toml',
          'README.md',
          '.env',
          'assets',
          'parts',
        ]
      }
      if (path === nodePath.join(projectRoot, 'parts')) {
        return ['wheel.kcl']
      }
      return []
    }
  )
  const stat = vi.fn(async (path: string) => ({
    kind:
      path === projectRoot ||
      path.endsWith(`${nodePath.sep}assets`) ||
      path.endsWith(`${nodePath.sep}parts`)
        ? 'directory'
        : 'file',
    size: path.endsWith(`${nodePath.sep}.gitignore`)
      ? (options.gitignoreFiles?.[path]?.length ?? 0)
      : 20,
  }))
  const fileOperations = {
    readDirectory,
    readFile,
    stat,
    writeFile: vi.fn(),
  } as unknown as FileOperationsRegistryService
  const { sent, ws } = makeSocket()
  const commands = createProjectReferenceCommands({
    entries,
    fileOperations: options.fileOperations ?? fileOperations,
    getApiToken: options.getApiToken ?? (() => 'token'),
  })
  let nextRequest = 0
  async function request(
    commandId: string,
    args: Record<string, unknown>,
    catalogRevision = 1
  ) {
    const requestId = `request-${++nextRequest}`
    expect(
      commands.handleRequest(ws, {
        client_command_request: {
          request_id: requestId,
          catalog_revision: catalogRevision,
          command_id: commandId,
          arguments: args,
        },
      })
    ).toBe(true)
    await vi.waitFor(() => {
      expect(sent.some((frame) => frame.request_id === requestId)).toBe(true)
    })
    return sent.find((frame) => frame.request_id === requestId) as {
      request_id: string
      status: string
      result?: Record<string, unknown>
      error?: string
    }
  }
  return {
    commands,
    entries,
    fileOperations,
    readDirectory,
    readFile,
    request,
    sent,
    stat,
    ws,
  }
}

async function searchProjectId(
  request: ReturnType<typeof fixture>['request'],
  query: string
) {
  const found = await request('projects.search', { query })
  return (found.result?.projects as Array<{ project_id: string }>)[0].project_id
}

describe('Zookeeper project reference commands', () => {
  beforeAll(async () => {
    await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
  })

  it('advertises local reference commands without exposing source paths', async () => {
    const { commands, request, sent, ws } = fixture()
    commands.advertise(ws)
    const catalog = sent[0]
    expect(catalog.type).toBe('update_client_command_schema')
    expect(
      (catalog.commands as Array<{ id: string }>).map((cmd) => cmd.id)
    ).toEqual(['projects.search', 'projects.list_files', 'projects.read_file'])

    const response = await request('projects.search', { query: 'TRUCK' })
    expect(response.status).toBe('succeeded')
    const projects = response.result?.projects as Array<{
      project_id: string
      name: string
      source: string
    }>
    expect(projects).toHaveLength(1)
    expect(projects.map((project) => project.source)).toEqual(['local'])
    expect(JSON.stringify(projects)).not.toContain('/private/library')
    expect(JSON.stringify(projects)).not.toContain('cloud-123')
  })

  it('rejects requests for another catalog revision', async () => {
    const { commands, request, sent, ws } = fixture()
    commands.advertise(ws)
    expect(sent[0]).toMatchObject({
      type: 'update_client_command_schema',
      revision: 1,
    })
    const response = await request('projects.search', { query: 'TRUCK' }, 2)
    expect(response.status).toBe('rejected')
    expect(response.error).toBe('The command catalog changed.')
  })

  it('uses Home fuzzy matching for project titles and names', async () => {
    const { request } = fixture({
      initialEntries: [{ ...localProject, title: 'Wheel assembly' }],
    })
    for (const query of ['wheal assembly', 'TRUCK']) {
      expect(
        (await request('projects.search', { query })).result?.projects
      ).toHaveLength(1)
    }
  })

  it('reads other UTF-8 text files and rejects binary content', async () => {
    const { request, readFile } = fixture()
    const projectId = await searchProjectId(request, 'TRUCK')
    for (const [path, content] of [
      ['README.md', '# Assembly notes'],
      ['dimensions.csv', 'width,height\n20,40\n'],
    ]) {
      readFile.mockResolvedValueOnce(new TextEncoder().encode(content))
      expect(
        (await request('projects.read_file', { project_id: projectId, path }))
          .result?.content
      ).toBe(content)
    }
    readFile.mockResolvedValueOnce(new Uint8Array([65, 1, 66]))
    expect(
      (
        await request('projects.read_file', {
          project_id: projectId,
          path: 'part.bin',
        })
      ).status
    ).toBe('rejected')
  })

  it('rejects invalid arguments and unknown command IDs', async () => {
    const { request } = fixture()

    const invalidArguments = await request('projects.search', {
      query: 'TRUCK',
      unexpected: true,
    })
    const unknownCommand = await request('projects.unknown', {})

    expect(invalidArguments).toMatchObject({
      status: 'rejected',
      error: 'query or offset is invalid.',
    })
    expect(unknownCommand).toMatchObject({
      status: 'rejected',
      error: 'Unknown client command.',
    })
  })

  it('rechecks library membership for a retried read after reconnect', async () => {
    const { commands, entries, request, ws } = fixture()
    commands.advertise(ws)
    const projectId = await searchProjectId(request, 'TRUCK')
    const args = { project_id: projectId, path: 'main.kcl' }
    const first = await request('projects.read_file', args)
    expect(first.result?.content).toBe('wheel = circle(10)')

    entries.value = [cloudProject]
    const next = makeSocket()
    commands.advertise(next.ws)
    commands.handleRequest(next.ws, {
      client_command_request: {
        request_id: first.request_id,
        catalog_revision: 1,
        command_id: 'projects.read_file',
        arguments: args,
      },
    })
    await vi.waitFor(() => {
      expect(
        next.sent.some((frame) => frame.request_id === first.request_id)
      ).toBe(true)
    })
    expect(
      next.sent.find((frame) => frame.request_id === first.request_id)
    ).toMatchObject({
      status: 'rejected',
      error: 'Invalid project_id, path, or offset.',
    })
  })

  it('rejects an in-flight file read after the project leaves the library', async () => {
    const { entries, readFile, request } = fixture()
    const projectId = await searchProjectId(request, 'TRUCK')
    const delayedRead = Promise.withResolvers<Uint8Array<ArrayBuffer>>()
    readFile.mockReturnValueOnce(delayedRead.promise)

    const read = request('projects.read_file', {
      project_id: projectId,
      path: 'main.kcl',
    })
    await vi.waitFor(() => expect(readFile).toHaveBeenCalledOnce())
    entries.value = [cloudProject]
    delayedRead.resolve(new TextEncoder().encode('wheel = circle(10)'))

    expect(await read).toMatchObject({
      status: 'rejected',
      error: 'The library project changed. Search again.',
    })
  })

  it('ignores requests and in-flight results from an earlier socket', async () => {
    const { commands, entries, readDirectory, request, sent, stat, ws } =
      fixture()
    commands.advertise(ws)
    const projectId = await searchProjectId(request, 'TRUCK')
    let finishRead!: (names: readonly string[]) => void
    const pausedRead = new Promise<readonly string[]>((resolve) => {
      finishRead = resolve
    })
    readDirectory.mockImplementationOnce(() => pausedRead)
    const message = {
      client_command_request: {
        request_id: 'in-flight-read',
        catalog_revision: 1,
        command_id: 'projects.list_files',
        arguments: { project_id: projectId },
      },
    }
    commands.handleRequest(ws, message)
    await vi.waitFor(() => expect(readDirectory).toHaveBeenCalledOnce())

    const next = makeSocket()
    commands.advertise(next.ws)
    commands.handleRequest(ws, {
      client_command_request: {
        ...message.client_command_request,
        request_id: 'late-old-socket',
      },
    })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(readDirectory).toHaveBeenCalledOnce()
    expect(sent.some((frame) => frame.request_id === 'late-old-socket')).toBe(
      false
    )

    entries.value = [cloudProject]
    commands.handleRequest(next.ws, message)
    await vi.waitFor(() => {
      expect(
        next.sent.some((frame) => frame.request_id === 'in-flight-read')
      ).toBe(true)
    })
    expect(
      next.sent.find((frame) => frame.request_id === 'in-flight-read')?.status
    ).toBe('rejected')

    finishRead(['main.kcl'])
    await vi.waitFor(() =>
      expect(stat).toHaveBeenCalledWith(
        nodePath.join(projectRoot, 'main.kcl'),
        {
          followSymlinks: false,
        }
      )
    )
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(sent.some((frame) => frame.request_id === 'in-flight-read')).toBe(
      false
    )
  })

  it('finds projects beyond the first page of library results', async () => {
    const { entries, request } = fixture()
    entries.value = Array.from({ length: 25 }, (_, index) => ({
      ...localProject,
      id: `library-${index}`,
      name: `TRUCK ${index}`,
    }))
    const first = await request('projects.search', { query: 'TRUCK' })
    expect((first.result?.projects as unknown[]).length).toBe(20)
    expect(first.result?.next_offset).toBe(20)
    const second = await request('projects.search', {
      query: 'TRUCK',
      offset: first.result?.next_offset,
    })
    expect((second.result?.projects as unknown[]).length).toBe(5)
    expect(second.result?.next_offset).toBeNull()
  })

  it('truncates a project title before a character split by the limit', async () => {
    const prefix = 'x'.repeat(299)
    const { request } = fixture({
      initialEntries: [{ ...localProject, name: `${prefix}😀` }],
    })

    const response = await request('projects.search', { query: '' })

    expect(response.result?.projects).toEqual([
      expect.objectContaining({ name: prefix }),
    ])
  })

  it('lists and reads nested KCL without opening or writing the source', async () => {
    const { fileOperations, readFile, request } = fixture()
    const absolutePath = nodePath.join(projectRoot, 'parts', 'wheel.kcl')
    const content = 'wheel = circle(12)'
    readFile.mockResolvedValueOnce(new TextEncoder().encode(content))
    const projectId = await searchProjectId(request, 'TRUCK')
    const listing = await request('projects.list_files', {
      project_id: projectId,
    })
    expect(listing.result?.files).toEqual([
      'main.kcl',
      'parts/wheel.kcl',
      'project.toml',
      'README.md',
    ])
    const read = await request('projects.read_file', {
      project_id: projectId,
      path: 'parts/wheel.kcl',
    })
    expect(read.result?.content).toBe(content)
    expect(readFile).toHaveBeenCalledWith(absolutePath, {
      maxBytes: 256 * 1024,
    })
    expect(fileOperations.stat).toHaveBeenCalledWith(absolutePath, {
      followSymlinks: false,
    })
    expect(fileOperations.writeFile).not.toHaveBeenCalled()
  })

  it('reads a known local KCL file without enumerating the project', async () => {
    const { readDirectory, request } = fixture()
    readDirectory.mockRejectedValue(new Error('Directory listing unavailable'))
    const projectId = await searchProjectId(request, 'TRUCK')

    const read = await request('projects.read_file', {
      project_id: projectId,
      path: 'main.kcl',
    })

    expect(read.result?.content).toBe('wheel = circle(10)')
    expect(readDirectory).not.toHaveBeenCalled()
  })

  it('honors root and nested .gitignore rules in listings and direct reads', async () => {
    const root = projectRoot
    const { readFile, request } = fixture({
      gitignoreFiles: {
        [nodePath.join(root, '.gitignore')]: '/main.kcl\n/assets/\n',
        [nodePath.join(root, 'parts', '.gitignore')]: '/wheel.kcl\n',
      },
    })
    const projectId = await searchProjectId(request, 'TRUCK')
    const listing = await request('projects.list_files', {
      project_id: projectId,
    })
    expect(listing.result?.files).toEqual(['project.toml', 'README.md'])

    for (const path of ['main.kcl', 'parts/wheel.kcl', 'assets/ignored.kcl']) {
      const read = await request('projects.read_file', {
        project_id: projectId,
        path,
      })
      expect(read.status).toBe('rejected')
      expect(readFile.mock.calls.map(([filePath]) => filePath)).not.toContain(
        nodePath.join(root, path)
      )
    }
  })

  it('rejects listing and direct reads when the bounded rules read fails', async () => {
    const ignorePath = nodePath.join(projectRoot, '.gitignore')
    const { readFile, request } = fixture({
      gitignoreFiles: { [ignorePath]: '/main.kcl\n' },
    })
    readFile.mockRejectedValue(new Error('EFBIG'))
    const projectId = await searchProjectId(request, 'TRUCK')

    const listing = await request('projects.list_files', {
      project_id: projectId,
    })
    const read = await request('projects.read_file', {
      project_id: projectId,
      path: 'main.kcl',
    })

    expect(listing.status).toBe('rejected')
    expect(read.status).toBe('rejected')
    expect(readFile.mock.calls).toEqual([
      [ignorePath, { maxBytes: 256 * 1024 }],
      [ignorePath, { maxBytes: 256 * 1024 }],
    ])
  })

  it('rejects traversal, hidden files, and a project removed from the library', async () => {
    const { entries, readFile, request } = fixture()
    const projectId = await searchProjectId(request, 'TRUCK')
    for (const path of ['../secret.kcl', '.env', 'parts/../../secret.kcl']) {
      const response = await request('projects.read_file', {
        project_id: projectId,
        path,
      })
      expect(response.status).toBe('rejected')
    }
    entries.value = [cloudProject]
    const response = await request('projects.list_files', {
      project_id: projectId,
    })
    expect(response.status).toBe('rejected')
    expect(readFile).not.toHaveBeenCalled()
  })

  it('blocks real desktop symlinks and Windows junctions outside the project', async () => {
    const temp = await mkdtemp(
      nodePath.join(tmpdir(), 'zds-project-reference-')
    )
    const root = nodePath.join(temp, 'project')
    const outside = nodePath.join(temp, 'outside')
    const runtime = createFileOperationsScheduler(nodeFileSystem.impl)
    try {
      await mkdir(root)
      await mkdir(outside)
      await writeFile(nodePath.join(root, 'main.kcl'), 'cube = 1')
      await writeFile(nodePath.join(outside, 'secret.kcl'), 'secret = 1')
      await writeFile(nodePath.join(outside, '.gitignore'), '/main.kcl\n')
      await symlink(
        outside,
        nodePath.join(root, 'linked'),
        process.platform === 'win32' ? 'junction' : 'dir'
      )
      if (process.platform !== 'win32') {
        await symlink(
          nodePath.join(outside, '.gitignore'),
          nodePath.join(root, '.gitignore'),
          'file'
        )
        await symlink(
          nodePath.join(outside, 'secret.kcl'),
          nodePath.join(root, 'secret.kcl'),
          'file'
        )
      }
      const { request } = fixture({
        initialEntries: [{ ...localProject, localProjectPath: root }],
        fileOperations: runtime.operations,
      })
      const projectId = await searchProjectId(request, 'TRUCK')

      const listing = await request('projects.list_files', {
        project_id: projectId,
      })
      expect(listing.result?.files).toEqual(['main.kcl'])
      const forbiddenPaths =
        process.platform === 'win32'
          ? ['linked/secret.kcl']
          : ['secret.kcl', 'linked/secret.kcl']
      for (const forbiddenPath of forbiddenPaths) {
        const read = await request('projects.read_file', {
          project_id: projectId,
          path: forbiddenPath,
        })
        expect(read.status).toBe('rejected')
      }
    } finally {
      await runtime.dispose()
      await rm(temp, { recursive: true, force: true })
    }
  })

  it('keeps Unicode characters whole across file pages', async () => {
    const { readFile, request } = fixture()
    const content = `${'a'.repeat(7_999)}🚗 more`
    readFile.mockResolvedValue(new TextEncoder().encode(content))
    const projectId = await searchProjectId(request, 'TRUCK')
    const first = await request('projects.read_file', {
      project_id: projectId,
      path: 'main.kcl',
    })
    const missingVersion = await request('projects.read_file', {
      project_id: projectId,
      path: 'main.kcl',
      offset: first.result?.next_offset,
    })
    const second = await request('projects.read_file', {
      project_id: projectId,
      path: 'main.kcl',
      offset: first.result?.next_offset,
      version: first.result?.version,
    })

    expect(first.result?.next_offset).toBe(7_999)
    expect(missingVersion.error).toBe(
      'version is required for continued reads.'
    )
    expect(`${first.result?.content}${second.result?.content}`).toBe(content)
    const invalid = await request('projects.read_file', {
      project_id: projectId,
      path: 'main.kcl',
      offset: 8_000,
      version: first.result?.version,
    })
    expect(invalid.status).toBe('rejected')
  })

  it('rejects a later page when the source changes without changing length', async () => {
    const { readFile, request } = fixture()
    readFile
      .mockResolvedValueOnce(new TextEncoder().encode('a'.repeat(8_001)))
      .mockResolvedValueOnce(new TextEncoder().encode('b'.repeat(8_001)))
    const projectId = await searchProjectId(request, 'TRUCK')
    const first = await request('projects.read_file', {
      project_id: projectId,
      path: 'main.kcl',
    })
    const second = await request('projects.read_file', {
      project_id: projectId,
      path: 'main.kcl',
      offset: first.result?.next_offset,
      version: first.result?.version,
    })

    expect(first.result?.next_offset).toBe(8_000)
    expect(second.status).toBe('rejected')
    expect(second.error).toBe(
      'File changed while reading. Start again from offset 0.'
    )
  })

  it('does not include local paths in failed command responses', async () => {
    const { readDirectory, request } = fixture()
    readDirectory.mockRejectedValueOnce(
      new Error('Unable to read-directory /private/library/TRUCK')
    )
    const projectId = await searchProjectId(request, 'TRUCK')
    const response = await request('projects.list_files', {
      project_id: projectId,
    })

    expect(response.status).toBe('rejected')
    expect(response.error).not.toContain('/private/library/TRUCK')
    expect(response.error).toBe('Could not access the library project.')
  })
})
