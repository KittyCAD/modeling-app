import { signal } from '@preact/signals-core'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import nodePath from 'node:path'
import { decode } from '@msgpack/msgpack'
import { createTwoFilesPatch } from 'diff'
import { expect, it, vi } from 'vitest'
import { waitFor } from 'xstate'
import type { BillingRegistryService } from '@src/lib/billing/registry/contract'
import { listLocalCamRuns } from '@src/lib/cam/localPrograms'
import { readTextFile } from '@src/lib/fileSystem/readTextFile'
import { createFileOperationsScheduler } from '@src/lib/fileSystem/scheduler'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { createMemoryFileSystem } from '@src/lib/fs-zds/memory'
import nodefs from '@src/lib/fs-zds/nodefs'
import type { ZDSProject } from '@src/lib/projectSession'
import { createProjectOperations } from '@src/lib/projectSession/projectOperations'
import { createProjectForTest } from '@src/lib/projectTestUtils'
import { createZookeeperSessionController } from '@src/lib/zookeeper/registry/controller'
import { ControllableSetupWebSocket } from '@src/lib/zookeeper/testUtils'
import {
  isMlCopilotUserRequest,
  ZookeeperManagerStates,
} from '@src/lib/zookeeper/zookeeperManagerMachine'
import { buildModelingMachineInput } from '@src/unitTestUtils'

it('generates and lists CAM locally and sends saved KCL with a later Projects follow-up', async () => {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
  const fs = createMemoryFileSystem(nodefs.impl)
  const path = fs.resolve('/projects/bracket')
  const mainFile = {
    path: fs.join(path, 'main.kcl'),
    name: 'main.kcl',
    children: null,
  }
  const project = createProjectForTest(path, {
    name: 'bracket',
    default_file: mainFile.path,
    children: [mainFile],
    kcl_file_count: 1,
    cloudProjectId: '12902000-0000-4000-8000-000000000091',
  })
  const initialCode = '@settings(kclVersion = 3.0)\ncubeCount = 0\n'
  const savedCode = '@settings(kclVersion = 3.0)\ncubeCount = 20\n'
  await fs.mkdir(path, { recursive: true })
  await fs.writeFile(mainFile.path, new TextEncoder().encode(initialCode))

  const { kclManager, wasmInstance } = await buildModelingMachineInput()
  kclManager.path = mainFile.path
  kclManager.systemDeps.projectPath.value = path
  kclManager.updateCodeEditor(initialCode, { shouldWriteToDisk: false })
  const ast = await kclManager.safeParse(initialCode)
  if (!ast) throw new Error('Expected a parsed model')
  kclManager.ast = ast
  kclManager.hasEditsSinceLastExecutionSignal.value = false
  const contents = new Uint8Array([1, 2, 3])
  vi.spyOn(kclManager.rustContext, 'export').mockResolvedValue([
    { name: 'part.step', contents },
  ])
  const camOutput = await mkdtemp(nodePath.join(tmpdir(), 'zds-chat-cam-'))
  const directory = nodePath.join(camOutput, 'run-test', 'gcode')
  const runLocalCam = vi.fn(async () => {
    await mkdir(directory, { recursive: true })
    await Promise.all([
      writeFile(nodePath.join(directory, 'project-path.txt'), path),
      writeFile(nodePath.join(directory, 'source-path.txt'), mainFile.path),
      writeFile(nodePath.join(directory, '02-top-rough.nc'), 'G0 X0 Y0'),
    ])
    return {
      directory,
      programs: [{ name: '02-top-rough.nc', rotateX: 0, rotateY: 0 }],
    }
  })
  const listSavedPrograms = vi.fn((projectPath: string) =>
    listLocalCamRuns(camOutput, projectPath)
  )
  const readFileBounded = vi.fn(async (file: string) => readFile(file))
  const openProject = {
    projectIORefSignal: signal(project),
    executingEditor: signal(kclManager),
    executingFileEntry: signal(mainFile),
  } satisfies Pick<
    ZDSProject,
    'projectIORefSignal' | 'executingEditor' | 'executingFileEntry'
  >
  const activeProject = signal<ZDSProject | undefined>(
    openProject as ZDSProject
  )
  const scheduler = createFileOperationsScheduler(fs)
  const operations = scheduler.operations
  const billing: Pick<BillingRegistryService, 'send'> = { send: vi.fn() }
  ControllableSetupWebSocket.instances = []
  vi.stubGlobal('WebSocket', ControllableSetupWebSocket)
  vi.stubEnv('VITE_ZDS_DFM_RUNNER', 'test-dfm-runner')
  vi.stubGlobal('electron', {
    runLocalCam,
    listLocalCamRuns: listSavedPrograms,
    readFileBounded,
    path: nodePath,
    getAppTestProperty: vi.fn().mockResolvedValue(path),
  })
  const controller = createZookeeperSessionController({
    apiToken: 'test-token',
    billing: billing as BillingRegistryService,
    conversationStore: {
      readHistory: async () => [],
      saveProjectConversationId: async () => undefined,
    },
    fileOperations: operations,
    kclManager,
    project: activeProject,
    projectId: undefined,
    projectReference: project,
    session: {
      refreshProject: vi.fn(),
      openFile: vi.fn(),
      storageFor: vi.fn(),
    },
    projectOperations: createProjectOperations({
      operations,
      wasm: async () => wasmInstance,
    }),
  })

  try {
    const conversationId = '12902000-0000-4000-8000-000000000092'
    controller.sendOrQueue(
      'Generate CAM for the enclosure with finishing stepover 45%',
      undefined,
      []
    )
    await vi.waitFor(() =>
      expect(ControllableSetupWebSocket.instances).toHaveLength(1)
    )
    const [socket] = ControllableSetupWebSocket.instances
    socket.open()
    await expect
      .poll(() => socket.sentPayloads)
      .toContain(JSON.stringify({ type: 'list_modes' }))
    const sentPrompts: Array<{ text: string; mainFile: string }> = []
    vi.spyOn(socket, 'send').mockImplementation(
      (payload: string | Uint8Array) => {
        if (typeof payload === 'string') return
        const request = decode(payload)
        if (!isMlCopilotUserRequest(request)) return
        sentPrompts.push({
          text: request.content,
          mainFile: new TextDecoder().decode(
            Uint8Array.from(request.current_files?.['main.kcl'] ?? [])
          ),
        })
      }
    )
    socket.receive({ conversation_id: { conversation_id: conversationId } })
    await waitFor(
      controller.actor,
      ({ context }) =>
        context.conversation?.exchanges[0]?.deltasAggregated.includes(
          '02-top-rough.nc'
        ) === true,
      { timeout: 5_000 }
    )
    expect(runLocalCam).toHaveBeenCalledExactlyOnceWith(
      contents,
      mainFile.path,
      path,
      { finish_stepover_percent: 45 }
    )
    expect(
      controller.actor.getSnapshot().context.conversation?.exchanges[0]
        ?.deltasAggregated
    ).toContain('Generated 1 CAM program.')
    expect(
      controller.actor.getSnapshot().context.conversation?.exchanges[0]
        ?.deltasAggregated
    ).toContain('Finishing stepover 45%')
    expect(sentPrompts).toEqual([])
    expect(await readTextFile(operations, mainFile.path)).toBe(initialCode)

    const separateRun = nodePath.join(camOutput, 'run-other-project', 'gcode')
    await mkdir(separateRun, { recursive: true })
    await Promise.all([
      writeFile(nodePath.join(directory, '03-top-finish.nc'), 'G0 X0 Y0'),
      writeFile(
        nodePath.join(separateRun, 'project-path.txt'),
        '/projects/other'
      ),
      writeFile(nodePath.join(separateRun, 'different-project.nc'), 'G0 X0 Y0'),
    ])
    kclManager.hasEditsSinceLastExecutionSignal.value = true
    controller.sendOrQueue(
      'What are the CAM programs that got generated?',
      undefined,
      []
    )
    await waitFor(
      controller.actor,
      ({ context }) => context.conversation?.exchanges.length === 2,
      { timeout: 5_000 }
    )
    const listed =
      controller.actor.getSnapshot().context.conversation?.exchanges[1]
        ?.deltasAggregated
    expect(listed).toContain('02-top-rough.nc')
    expect(listed).toContain('03-top-finish.nc')
    expect(listed).not.toContain('different-project.nc')
    expect(listSavedPrograms).toHaveBeenCalledExactlyOnceWith(path)
    expect(runLocalCam).toHaveBeenCalledOnce()
    expect(sentPrompts).toEqual([])

    const timingReport = nodePath.join(directory, 'machining-time.txt')
    const drillProgram = '04-top-drill-blind-3.175mm.nc'
    const profileProgram = '06-top-profile.nc'
    await Promise.all([
      writeFile(nodePath.join(directory, drillProgram), 'G0 X0 Y0'),
      writeFile(nodePath.join(directory, profileProgram), 'G0 X0 Y0'),
      writeFile(
        timingReport,
        [
          'Estimated machining time (rapid rate 3000 mm/min)',
          `  ${drillProgram}                 0.095 h`,
          `  ${profileProgram}               1.155 h`,
          '  Total                           56.379 h',
          'Uses programmed feeds. Acceleration, initial positioning, tool changes and re-fixturing are excluded.',
        ].join('\n')
      ),
    ])
    controller.sendOrQueue(
      'How long does 04 top drill blind take to mill?',
      undefined,
      []
    )
    await waitFor(
      controller.actor,
      ({ context }) =>
        context.conversation?.exchanges[2]?.deltasAggregated.includes(
          '**5 min 42 s**'
        ) === true,
      { timeout: 5_000 }
    )
    expect(
      controller.actor.getSnapshot().context.conversation?.exchanges[2]
        ?.deltasAggregated
    ).toContain(`\`${drillProgram}\``)
    expect(readFileBounded).toHaveBeenCalledExactlyOnceWith(
      timingReport,
      64 * 1024
    )
    controller.sendOrQueue(
      'How long does 06-top-profile nc operation take to run?',
      undefined,
      []
    )
    await waitFor(
      controller.actor,
      ({ context }) =>
        context.conversation?.exchanges[3]?.deltasAggregated.includes(
          '**1 h 9 min 18 s**'
        ) === true,
      { timeout: 5_000 }
    )
    expect(
      controller.actor.getSnapshot().context.conversation?.exchanges[3]
        ?.deltasAggregated
    ).toContain(`\`${profileProgram}\``)
    controller.sendOrQueue("What's the total machining time?", undefined, [])
    await waitFor(
      controller.actor,
      ({ context }) =>
        context.conversation?.exchanges[4]?.deltasAggregated.includes(
          '56.379 h'
        ) === true,
      { timeout: 5_000 }
    )
    expect(readFileBounded).toHaveBeenCalledTimes(3)
    expect(sentPrompts).toEqual([])

    vi.spyOn(kclManager, 'modelingState', 'get').mockReturnValue({
      matches: (state: string) => state === 'idle',
      context: { selectionRanges: null },
    } as unknown as NonNullable<typeof kclManager.modelingState>)
    controller.sendOrQueue(
      'Open DfM Review and select the through holes',
      undefined,
      []
    )
    await expect.poll(() => kclManager.dfmFeatureRequest.peek()).not.toBeNull()
    const dfm = kclManager.dfmFeatureRequest.peek()
    expect(dfm?.selector).toEqual({ category: 'Through hole' })
    dfm?.finish({ status: 'selected', ids: ['hole:7'] })
    await waitFor(
      controller.actor,
      ({ context }) =>
        context.conversation?.exchanges[5]?.deltasAggregated.includes(
          'hole:7'
        ) === true,
      { timeout: 5_000 }
    )
    expect(sentPrompts).toEqual([])

    controller.sendOrQueue('Make 20 cubes', undefined, [])
    await waitFor(controller.actor, (state) => state.context.awaitingResponse, {
      timeout: 5_000,
    })
    expect(sentPrompts).toEqual([
      { text: 'Make 20 cubes', mainFile: initialCode },
    ])

    // Leaving the editor keeps its last source in the session's project context.
    activeProject.value = undefined
    socket.receive({
      tool_output: {
        result: {
          type: 'edit_kcl_code',
          status_code: 200,
          outputs: { 'main.kcl': savedCode },
          zookeeper_edit_patch: {
            run_id: '12902000-0000-4000-8000-000000000093',
            changed_files: [
              {
                path: 'main.kcl',
                status: 'modified',
                diff: createTwoFilesPatch(
                  'a/main.kcl',
                  'b/main.kcl',
                  initialCode,
                  savedCode
                ),
              },
            ],
          },
        },
      },
    })
    await expect
      .poll(() => readTextFile(operations, mainFile.path))
      .toBe(savedCode)
    socket.receive({ end_of_stream: { whole_response: 'I made 20 cubes.' } })
    await waitFor(
      controller.actor,
      (state) =>
        state.matches(ZookeeperManagerStates.Ready) &&
        !state.context.awaitingResponse,
      { timeout: 5_000 }
    )

    expect(
      controller.runConversationAction(conversationId, {
        type: 'prompt',
        prompt: 'Add one more cube',
      })
    ).toBeUndefined()
    await waitFor(controller.actor, (state) => state.context.awaitingResponse, {
      timeout: 5_000,
    })
    expect(sentPrompts).toEqual([
      { text: 'Make 20 cubes', mainFile: initialCode },
      { text: 'Add one more cube', mainFile: savedCode },
    ])
  } finally {
    await controller.dispose()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    await scheduler.dispose()
    await rm(camOutput, { recursive: true, force: true })
  }
})
