import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { signal } from '@preact/signals-core'
import type { IElectronAPI } from '@root/interface'
import type { KclManager } from '@src/lang/KclManager'
import type { CamFeature, CamRun } from '@src/lib/cam/types'
import { createFileOperationsScheduler } from '@src/lib/fileSystem/scheduler'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import nodeFileSystem from '@src/lib/fs-zds/nodefs'
import {
  CamCommandError,
  createCamCommands,
  parseCamGenerationPrompt,
  parseCamListingPrompt,
  parseCamTimingPrompt,
} from '@src/lib/zookeeper/camCommands'
import type { createDfmCommands } from '@src/lib/zookeeper/dfmCommands'
import { createProjectReferenceCommands } from '@src/lib/zookeeper/projectReferenceCommands'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import type { HomeProjectEntry } from '@src/registry/contracts/homeProjects'

import { beforeAll, describe, expect, it, vi } from 'vitest'

const localProject: HomeProjectEntry = {
  id: 'local:/private/library/TRUCK',
  source: 'local',
  status: 'local',
  name: 'TRUCK',
  localProjectPath: '/private/library/TRUCK',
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
    cam?: ReturnType<typeof createCamCommands>
    dfm?: ReturnType<typeof createDfmCommands>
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
    if (path === '/private/library/TRUCK/main.kcl') {
      return new TextEncoder().encode('wheel = circle(10)')
    }
    return new TextEncoder().encode('')
  })
  const readDirectory = vi.fn(
    async (path: string): Promise<readonly string[]> => {
      if (path === '/private/library/TRUCK') {
        return [
          'main.kcl',
          'project.toml',
          'secrets.toml',
          '.env',
          'assets',
          'parts',
        ]
      }
      if (path === '/private/library/TRUCK/parts') {
        return ['wheel.kcl']
      }
      return []
    }
  )
  const stat = vi.fn(async (path: string) => ({
    kind:
      path === '/private/library/TRUCK' ||
      path.endsWith('/assets') ||
      path.endsWith('/parts')
        ? 'directory'
        : 'file',
    size: path.endsWith('/.gitignore')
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
    cam: options.cam,
    dfm: options.dfm,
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
      expect(
        sent.some(
          (frame) =>
            frame.request_id === requestId && frame.status !== 'accepted'
        )
      ).toBe(true)
    })
    return sent.find(
      (frame) => frame.request_id === requestId && frame.status !== 'accepted'
    ) as {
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

  it('recognizes direct requests for a saved program time or the run total', () => {
    expect(
      parseCamTimingPrompt('How long does 04 top drill blind take to mill?')
    ).toEqual({
      command_id: 'cam.read_timing',
      arguments: { programName: '04 top drill blind' },
    })
    expect(
      parseCamTimingPrompt('How long does it take to run all the NC files?')
    ).toEqual({
      command_id: 'cam.read_timing',
      arguments: {},
    })
    for (const prompt of [
      'How long does 06-top-profile nc operation take to run?',
      'How long does 06-top-profile nc operation take to run according to the CAM report?',
    ]) {
      expect(parseCamTimingPrompt(prompt)).toEqual({
        command_id: 'cam.read_timing',
        arguments: { programName: '06-top-profile' },
      })
    }
  })

  it('reads a saved timing report with an exact name and rejects ambiguous timing guesses', async () => {
    const directory = '/private/cam/run-test/gcode'
    const report = path.join(directory, 'machining-time.txt')
    const names = ['04-top-drill-blind-3.175mm.nc', '04-top-drill-blind-4mm.nc']
    const readFileBounded = vi.fn(async () =>
      new TextEncoder().encode(
        `${names[0]} 0.095 h\n${names[1]} 0.042 h\nTotal 0.137 h`
      )
    )
    const project = signal('/private/project')
    const model = {
      path: '/private/project/main.kcl',
      systemDeps: { projectPath: project },
    } as unknown as KclManager
    const electron = {
      path,
      readFileBounded,
      listLocalCamRuns: async () => [
        {
          directory,
          sourcePath: model.path,
          reportPaths: [report],
          programs: names.map((name) => ({ name })),
        },
      ],
    } as unknown as IElectronAPI
    const { commands, request, sent, ws } = fixture({
      cam: createCamCommands(electron, () => model),
    })
    commands.advertise(ws)
    expect(sent[0].commands).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'cam.read_timing' }),
      ])
    )
    expect(
      await request('cam.read_timing', { program_name: '04 top drill blind' })
    ).toMatchObject({
      status: 'succeeded',
      result: {
        timing: 'unavailable',
        message: expect.stringContaining('More than one'),
      },
    })
    expect(readFileBounded).not.toHaveBeenCalled()
    const response = await request('cam.read_timing', {
      program_name: names[0],
    })
    expect(response).toMatchObject({
      status: 'succeeded',
      result: { timing: 'recorded', program: names[0], hours: 0.095 },
    })
    expect(JSON.stringify(response)).not.toContain('/private')
    expect(readFileBounded).toHaveBeenCalledExactlyOnceWith(report, 64 * 1024)
    expect(
      await request('cam.read_timing', {
        program_name: '04-top-drill-blind-3.175mm nc operation',
      })
    ).toMatchObject({
      status: 'succeeded',
      result: { timing: 'recorded', program: names[0], hours: 0.095 },
    })
  })

  it('advertises the DfM selection command and returns the confirmed feature IDs', async () => {
    const execute = vi.fn(async () => ({
      status: 'selected' as const,
      ids: ['pocket:12'],
    }))
    const { commands, request, sent, ws } = fixture({ dfm: { execute } })
    commands.advertise(ws)
    expect(sent[0].commands).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'dfm.select_features' }),
      ])
    )
    const response = await request('dfm.select_features', {
      feature_ids: ['pocket:12'],
    })
    expect(sent[1]).toMatchObject({ status: 'accepted' })
    expect(response).toMatchObject({
      status: 'succeeded',
      result: { status: 'selected', ids: ['pocket:12'] },
    })
    expect(execute).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        command_id: 'dfm.select_features',
        arguments: { selector: { ids: ['pocket:12'] } },
      })
    )
  })

  it('recognizes direct CAM requests without routing CAM questions into generation', () => {
    expect(parseCamGenerationPrompt('Generate CAM')).toEqual({
      command_id: 'cam.generate',
      arguments: {},
    })
    expect(
      parseCamGenerationPrompt(
        'Regenerate CAM for `pocket:179` with finishing stepover 45%.'
      )
    ).toEqual({
      command_id: 'cam.generate',
      arguments: {
        ids: ['pocket:179'],
        parameters: { finish_stepover_percent: 45 },
      },
    })
    expect(
      parseCamGenerationPrompt('Generate CAM with finishing stepover 101%')
    ).toBeInstanceOf(CamCommandError)
    expect(
      parseCamGenerationPrompt(
        'Generate CAM with milling feed 350 mm/min and a 45% finishing step-over'
      )
    ).toEqual({
      command_id: 'cam.generate',
      arguments: {
        parameters: { mill_feed_mm_min: 350, finish_stepover_percent: 45 },
      },
    })
    expect(
      parseCamGenerationPrompt(
        'Can you generate CAM for all the through holes?'
      )
    ).toEqual({
      command_id: 'cam.generate',
      arguments: { group: 'through-hole' },
    })
    expect(
      parseCamGenerationPrompt(
        'Generate CAM for feature IDs pocket:5 and pocket:8'
      )
    ).toEqual({
      command_id: 'cam.generate',
      arguments: { ids: ['pocket:5', 'pocket:8'] },
    })
    expect(
      parseCamGenerationPrompt('Generate CAM with a specific cutter')
    ).toBeInstanceOf(CamCommandError)
    expect(
      parseCamGenerationPrompt('How would you generate CAM for this enclosure?')
    ).toBeUndefined()
  })

  it('recognizes generated-program and project history questions as disk lookups', () => {
    for (const prompt of [
      'What are the CAM programs that got generated?',
      'Which CAM programs did you generate?',
      'Can you tell me what CAM programs were generated?',
    ]) {
      expect(parseCamListingPrompt(prompt)).toEqual({
        command_id: 'cam.list_programs',
        arguments: { scope: 'latest' },
      })
    }
    expect(parseCamListingPrompt('Show me all saved CAM programs')).toEqual({
      command_id: 'cam.list_programs',
      arguments: { scope: 'all' },
    })
    expect(parseCamListingPrompt('Show me how to use G-code')).toBeUndefined()
  })

  it('advertises CAM and answers a hosted request with verified DfM feature IDs', async () => {
    const faceId = '0ebe06c7-e5ce-5329-8a12-5f233913662d'
    const name = '02-top-rough.nc'
    const directory = '/private/cam/run-test/gcode'
    const review = {
      archive: 'AQID',
      isCurrent: () => true,
      features: [{ id: 'pocket:12', targetFaceIds: [faceId] }],
    }
    const model = {
      path: '/private/project/main.kcl',
      systemDeps: { projectPath: signal('/private/project') },
      camRun: signal(null),
      camDfmReview: signal(review),
      camProgramRequest: signal(null),
      engineSceneGenerationSignal: signal(7),
      isExecutingSignal: signal(false),
      hasEditsSinceLastExecutionSignal: signal(false),
      hasErrors: () => false,
    } as unknown as KclManager
    const linkCamFaces = vi.fn(async () => ({
      [name]: [{ stepFace: 179, faceId, role: 'depth-target' }],
    }))
    const listLocalCamRuns = vi.fn(async () => [
      {
        directory: '/other-model',
        sourcePath: '/private/project/other.kcl',
        hasFaceTargets: true,
        programs: [{ name }],
      },
      {
        directory,
        sourcePath: model.path,
        hasFaceTargets: true,
        programs: [{ name }],
      },
    ])
    const electron = {
      path,
      listLocalCamRuns,
      linkCamFaces,
    } as unknown as IElectronAPI
    const { commands, request, sent, ws } = fixture({
      cam: createCamCommands(electron, () => model),
    })
    commands.advertise(ws)
    expect(sent[0].commands).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'projects.search' }),
        expect.objectContaining({ id: 'cam.inspect_program' }),
        expect.objectContaining({ id: 'cam.list_programs' }),
      ])
    )
    const response = await request('cam.inspect_program', {
      program_name: '02-top-rough',
      show_in_editor: true,
    })
    expect(linkCamFaces).toHaveBeenCalledExactlyOnceWith(directory, 'AQID', [])
    expect(listLocalCamRuns).toHaveBeenCalledExactlyOnceWith('/private/project')
    expect(response).toMatchObject({
      status: 'succeeded',
      result: {
        program: name,
        feature_ids: ['pocket:12'],
        targets: [
          { step_face: 179, role: 'depth-target', feature_ids: ['pocket:12'] },
        ],
      },
    })
    expect(JSON.stringify(response)).not.toContain('/private')
    expect(model.camProgramRequest.peek()).toEqual({
      file: path.join(directory, name),
      sceneGeneration: 7,
    })
    model.hasEditsSinceLastExecutionSignal.value = true
    const saved = await request('cam.list_programs', { scope: 'all' })
    expect(saved).toMatchObject({
      status: 'succeeded',
      result: {
        run_count: 2,
        runs: [
          { model: 'other.kcl', program_count: 1, programs: [{ name }] },
          { model: 'main.kcl', program_count: 1, programs: [{ name }] },
        ],
      },
    })
    expect(JSON.stringify(saved)).not.toContain('/private')
    expect(
      await request('cam.inspect_program', { program_name: name })
    ).toMatchObject({
      status: 'rejected',
      error: 'Render the current model before using CAM.',
    })
  })

  it('generates reviewed through-hole CAM once and returns the saved program names', async () => {
    const directory = '/private/cam/run-generated/gcode'
    const programs = [{ name: '01-drill.nc', rotateX: 0, rotateY: 0 }]
    const feature: CamFeature = {
      id: 'hole:12',
      kind: 'through-hole',
      faceIds: ['wall-face'],
      targetIds: ['wall-face'],
      approach: [0, 0, -1],
    }
    const model = {
      path: '/private/project/main.kcl',
      systemDeps: { projectPath: signal('/private/project') },
      ast: { body: [{}] },
      camRun: signal(null),
      camDfmReview: signal({
        archive: 'AQID',
        isCurrent: () => true,
        features: [{ id: feature.id, cam: feature }],
      }),
      engineSceneGenerationSignal: signal(7),
      isExecutingSignal: signal(false),
      hasEditsSinceLastExecutionSignal: signal(false),
      hasErrors: () => false,
    } as unknown as KclManager
    const output = Promise.withResolvers<CamRun>()
    const runFeatureCam = vi.fn(() => output.promise)
    const { commands, request, sent, ws } = fixture({
      cam: createCamCommands(
        { path, runFeatureCam } as unknown as IElectronAPI,
        () => model
      ),
    })
    commands.advertise(ws)
    const argumentsForCam = {
      feature_group: 'through-hole',
      parameters: { drill_peck_mm: 2 },
    }
    const pending = request('cam.generate', argumentsForCam)
    expect(sent[1]).toMatchObject({
      status: 'accepted',
      request_id: 'request-1',
    })
    commands.handleRequest(ws, {
      client_command_request: {
        request_id: 'request-1',
        catalog_revision: 1,
        command_id: 'cam.generate',
        arguments: argumentsForCam,
      },
    })
    output.resolve({ directory, programs })
    expect(await pending).toMatchObject({
      status: 'succeeded',
      result: {
        programs: [{ name: programs[0].name }],
        requested_features: 1,
        completed_features: 1,
      },
    })
    expect(runFeatureCam).toHaveBeenCalledExactlyOnceWith({
      archive: 'AQID',
      label: 'Zookeeper through-hole CAM',
      sourcePath: model.path,
      projectPath: '/private/project',
      features: [feature],
      parameters: { drill_peck_mm: 2 },
    })
    expect(model.camRun.peek()).toMatchObject({
      directory,
      programs,
      sourcePath: model.path,
      projectPath: '/private/project',
    })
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
    expect(response.result?.total).toBe(1)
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
      expect(stat).toHaveBeenCalledWith('/private/library/TRUCK/main.kcl', {
        followSymlinks: false,
      })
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
    expect(first.result?.total).toBe(25)
    expect(first.result?.next_offset).toBe(20)
    const second = await request('projects.search', {
      query: 'TRUCK',
      offset: first.result?.next_offset,
    })
    expect((second.result?.projects as unknown[]).length).toBe(5)
    expect(second.result?.total).toBe(25)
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
    const absolutePath = '/private/library/TRUCK/parts/wheel.kcl'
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
    const root = '/private/library/TRUCK'
    const { readFile, request } = fixture({
      gitignoreFiles: {
        [`${root}/.gitignore`]: '/main.kcl\n/assets/\n',
        [`${root}/parts/.gitignore`]: '/wheel.kcl\n',
      },
    })
    const projectId = await searchProjectId(request, 'TRUCK')
    const listing = await request('projects.list_files', {
      project_id: projectId,
    })
    expect(listing.result?.files).toEqual(['project.toml'])

    for (const path of ['main.kcl', 'parts/wheel.kcl', 'assets/ignored.kcl']) {
      const read = await request('projects.read_file', {
        project_id: projectId,
        path,
      })
      expect(read.status).toBe('rejected')
      expect(readFile.mock.calls.map(([filePath]) => filePath)).not.toContain(
        `${root}/${path}`
      )
    }
  })

  it('rejects listing and direct reads when the bounded rules read fails', async () => {
    const ignorePath = '/private/library/TRUCK/.gitignore'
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

  it('blocks real desktop file and directory symlinks outside the project', async () => {
    const temp = await mkdtemp(path.join(tmpdir(), 'zds-project-reference-'))
    const root = path.join(temp, 'project')
    const outside = path.join(temp, 'outside')
    const runtime = createFileOperationsScheduler(nodeFileSystem.impl)
    try {
      await mkdir(root)
      await mkdir(outside)
      await writeFile(path.join(root, 'main.kcl'), 'cube = 1')
      await writeFile(path.join(outside, 'secret.kcl'), 'secret = 1')
      await writeFile(path.join(outside, '.gitignore'), '/main.kcl\n')
      await symlink(
        path.join(outside, '.gitignore'),
        path.join(root, '.gitignore'),
        'file'
      )
      await symlink(outside, path.join(root, 'linked'), 'dir')
      await symlink(
        path.join(outside, 'secret.kcl'),
        path.join(root, 'secret.kcl'),
        'file'
      )
      const { request } = fixture({
        initialEntries: [{ ...localProject, localProjectPath: root }],
        fileOperations: runtime.operations,
      })
      const projectId = await searchProjectId(request, 'TRUCK')

      const listing = await request('projects.list_files', {
        project_id: projectId,
      })
      expect(listing.result?.files).toEqual(['main.kcl'])
      for (const forbiddenPath of ['secret.kcl', 'linked/secret.kcl']) {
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
