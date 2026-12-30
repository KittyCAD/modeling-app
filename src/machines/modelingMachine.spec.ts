import { createTestModelingContext } from '@src/lib/kcl/machine/testContext'
import type { ModelingServices } from '@src/lib/kcl/modeling/sessionController'
import { createModelingSession } from '@src/lib/kcl/modeling/sessionController'
import {
  positionLocalSketchSolveCamera,
  beginSketch,
} from '@src/lib/kcl/modeling/sketchLifecycle'
import * as downloads from '@src/lib/exportSave'
import * as prints from '@src/lib/exportMake'
import { exportModel, makeModel } from '@src/lib/kcl/modeling/outputCommands'
import { setupEngineTestWorld } from '@src/test-setup/engineTestWorld'
import type { SceneGraphDelta } from '@rust/kcl-lib/bindings/FrontendApi'
import type { EngineTestWorld } from '@src/test-setup/engineTestWorld'
import { getWallCodeRef } from '@src/lang/std/artifactGraph'
/** Engine-using integration tests of modelingMachine.
 * For engineless unit tests, see modelingMachine.test.ts */
import {
  type Artifact,
  type ArtifactGraph,
  assertParse,
  emptyExecState,
  emptyOperationsByModule,
  type ExecState,
} from '@src/lang/wasm'
import * as workflows from '@src/lang/modelingWorkflows'
import type { MachineManager } from '@src/lib/MachineManager'
import { modelingCommandCodemods } from '@src/lib/commandBarConfigs/modelingCommandCodemods'
import type { ModelingCommandSchema } from '@src/lib/commandBarConfigs/modelingCommandConfig'
import { stringToKclExpression } from '@src/lib/kclHelpers'
import type RustContext from '@src/lib/rustContext'
import { jsAppSettings } from '@src/lib/settings/settingsUtils'
import { getAstAndArtifactGraph } from '@src/lib/testHelpers'
import { StepSchema } from '@src/lib/stepSchema'
import { isErr } from '@src/lib/trap'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type { CommandBarActorType } from '@src/machines/commandBarMachine'
import type {
  Selections,
  DefaultPlane,
  ExtrudeFacePlane,
  OffsetPlane,
} from '@src/machines/modelingSharedTypes'
import type { ConnectionManager } from '@src/lib/engineConnection/connectionManager'
import {
  buildTheWorldAndNoEngineConnection,
  createProjectForTest,
} from '@src/unitTestUtils'
import toast from 'react-hot-toast'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { vi } from 'vitest'
import { createActor, fromPromise, toPromise } from 'xstate'

const GLOBAL_TIMEOUT_FOR_MODELING_MACHINE = 5000

const dummyInitSketchGraphDelta: SceneGraphDelta = Object.freeze({
  new_graph: {
    project: 0,
    file: 0,
    version: 0,
    objects: [],
    settings: {
      highlight_edges: false,
      enable_ssao: false,
      show_grid: false,
      replay: null,
      project_directory: null,
      current_file: null,
      fixed_size_grid: true,
      geometry_only: false,
    },
    sketch_mode: null,
  },
  new_objects: [],
  invalidates_ids: false,
  exec_outcome: {
    issues: [],
    variables: {},
    operations: emptyOperationsByModule(),
    artifactGraph: { map: {}, itemCount: 0 },
    namedViews: null,
    filenames: {},
    defaultPlanes: null,
    refactorMetadata: [],
    engineSceneGeneration: 0,
  },
})

let instanceInThisFile: ModuleType = null!
let kclManagerInThisFile: EngineTestWorld['kclManager'] = null!
let engineCommandManagerInThisFile: ConnectionManager = null!
let rustContextInThisFile: RustContext = null!
let commandBarActorInThisFile: CommandBarActorType = null!
let machineManagerInThisFile: MachineManager = null!

type TestWorld = Pick<
  Awaited<ReturnType<typeof buildTheWorldAndNoEngineConnection>>,
  | 'instance'
  | 'kclManager'
  | 'engineCommandManager'
  | 'rustContext'
  | 'commandBarActor'
  | 'machineManager'
>
let worldWithoutEngine: TestWorld

function setTestWorld(world: TestWorld) {
  instanceInThisFile = world.instance
  kclManagerInThisFile = world.kclManager
  engineCommandManagerInThisFile = world.engineCommandManager
  rustContextInThisFile = world.rustContext
  commandBarActorInThisFile = world.commandBarActor
  machineManagerInThisFile = world.machineManager
}

/** Scope live sessions to engine-backed suites and refresh their globals before each retry. */
function useEngineWorld() {
  setupEngineTestWorld(
    (world) => {
      world.kclManager.sceneInfra.camControls.localCameraMode = true
      setTestWorld(world)
    },
    { webrtc: false, geometryOnly: true }
  )
  afterAll(() => {
    setTestWorld(worldWithoutEngine)
  })
}

beforeAll(async () => {
  worldWithoutEngine = await buildTheWorldAndNoEngineConnection()
  setTestWorld(worldWithoutEngine)
})

describe('sketch entry on swept sketch-block faces', () => {
  useEngineWorld()

  it.each([
    { face: 'top', start: '[0mm, 2mm]', normal: 1 },
    { face: 'bottom', start: '[3mm, -2mm]', normal: -1 },
  ])(
    'starts a sketch on the $face face',
    async ({ face, start, normal }) => {
      const code = `@settings(defaultLengthUnit = mm, kclVersion = 3.0)
profile = sketch(on = XZ) {
  left = line(start = [0mm, -2mm], end = [0mm, 2mm])
  top = line(start = [0mm, 2mm], end = [3mm, 2mm])
  right = line(start = [3mm, 2mm], end = [3mm, -2mm])
  bottom = line(start = [3mm, -2mm], end = [0mm, -2mm])
}
path = sketch(on = XY) {
  arc1 = arc(start = [0mm, 0mm], end = [20mm, 20mm], center = [20mm, 0mm], direction = CW)
}
body = profile |> sweep(path = path)
`
      const { artifactGraph } = await getAstAndArtifactGraph(
        code,
        instanceInThisFile,
        kclManagerInThisFile
      )
      expect(kclManagerInThisFile.errors).toEqual([])
      const segmentStart = code.indexOf(`line(start = ${start}`)
      const wall = [...artifactGraph.values()].find((artifact) => {
        if (artifact.type !== 'wall') return false
        const source = getWallCodeRef(artifact, artifactGraph)
        return !isErr(source) && source.range[0] === segmentStart
      })
      if (!wall) throw new Error(`Missing ${face} sweep face`)

      const logic = fromPromise(beginSketch)
      const actor = createActor(logic, {
        input: {
          artifactOrPlaneId: wall.id,
          kclManager: kclManagerInThisFile,
          rustContext: rustContextInThisFile,
          engineCommandManager: engineCommandManagerInThisFile,
          wasmInstance: instanceInThisFile,
          projectRef: { current: createProjectForTest() },
        },
      })
      try {
        const done = toPromise(actor)
        actor.start()
        const result = await done
        expect(result.plane.zAxis[2]).toBeCloseTo(normal)
        expect(kclManagerInThisFile.code).toContain(
          `face001 = faceOf(body, face = ${face})`
        )
        expect(kclManagerInThisFile.code).toContain(
          'sketch001 = sketch(on = face001)'
        )
        expect(result.initialSceneGraphDelta.exec_outcome?.issues).toEqual([])

        const reloaded = await rustContextInThisFile.hackSetProgram(
          assertParse(kclManagerInThisFile.code, instanceInThisFile),
          jsAppSettings(rustContextInThisFile.settingsActor)
        )
        expect(reloaded.type).toBe('Success')
        if (reloaded.type === 'Success') {
          expect(reloaded.execOutcome.issues).toEqual([])
        }
      } finally {
        actor.stop()
      }
    },
    15_000
  )
})

describe('sketch entry on default planes', () => {
  useEngineWorld()

  it('reports the missing variable without retrying sketch creation', async () => {
    const kclManager = kclManagerInThisFile
    const rustContext = rustContextInThisFile
    const code = '@settings(kclVersion = 3.0)\nfault = missingName'
    kclManager.source.updateCodeEditor(code, { shouldWriteToDisk: false })
    await kclManager.executeCode(code)
    expect(kclManager.errors[0]?.kind).toBe('undefined_value')

    const logic = fromPromise(beginSketch)
    const actor = createActor(logic, {
      input: {
        artifactOrPlaneId: rustContext.defaultPlanes?.xy,
        kclManager,
        rustContext,
        engineCommandManager: engineCommandManagerInThisFile,
        wasmInstance: instanceInThisFile,
        projectRef: { current: createProjectForTest() },
      },
    })
    const setProgram = vi.spyOn(rustContext, 'hackSetProgram')
    const clear = vi.spyOn(rustContext, 'clearSketchCheckpoints')
    const newSketch = vi.spyOn(rustContext, 'newSketch')
    try {
      const done = toPromise(actor)
      actor.start()
      await expect(done).rejects.toMatchObject({
        kind: 'undefined_value',
        message: expect.stringContaining('missingName'),
      })
      expect(setProgram).toHaveBeenCalledOnce()
      expect(clear).not.toHaveBeenCalled()
      expect(newSketch).not.toHaveBeenCalled()
      expect(kclManager.code).toBe(code)
    } finally {
      actor.stop()
      newSketch.mockRestore()
      clear.mockRestore()
      setProgram.mockRestore()
    }
  }, 15_000)
})

describe('model export requests', () => {
  it('discards a completed STEP export if the originating view changed during export', async () => {
    const { kclManager, instance, rustContext } = worldWithoutEngine
    const files =
      Promise.withResolvers<Awaited<ReturnType<RustContext['export']>>>()
    const request = vi
      .spyOn(rustContext, 'export')
      .mockReturnValue(files.promise)
    const save = vi.spyOn(downloads, 'exportSave').mockResolvedValue(undefined)
    const ast = vi
      .spyOn(kclManager, 'ast', 'get')
      .mockReturnValue(
        assertParse('@settings(kclVersion = 3.0)\nwidth = 2', instance)
      )
    const clean = vi.spyOn(kclManager, 'hasErrors').mockReturnValue(false)
    let current = true
    try {
      const pending = exportModel({
        input: {
          data: { type: 'step' },
          kclManager,
          rustContext,
          fileName: 'model.step',
        },
        signal: new AbortController().signal,
        current: () => current,
      })
      expect(request).toHaveBeenCalledOnce()
      current = false
      files.resolve([{ name: 'model.step', contents: new Uint8Array() }])
      await pending
      expect(save).not.toHaveBeenCalled()
    } finally {
      request.mockRestore()
      save.mockRestore()
      ast.mockRestore()
      clean.mockRestore()
    }
  })

  it('discards the STL when the session cancels Make during export', async () => {
    const { machineManager, rustContext } = worldWithoutEngine
    const previous = machineManager.currentMachine
    const owner = new AbortController()
    const print = vi.spyOn(prints, 'exportMake').mockResolvedValue(null)
    const request = vi
      .spyOn(rustContext, 'export')
      .mockImplementation(async () => {
        owner.abort()
        return [{ name: 'model.stl', contents: new Uint8Array() }]
      })
    try {
      await makeModel({
        signal: owner.signal,
        current: () => true,
        input: {
          machineManager,
          rustContext,
          machine: {
            id: 'printer',
            hardware_configuration: { type: 'none' },
            machine_type: 'fused_deposition',
            make_model: {},
            state: { state: 'idle' },
          },
        },
      })
      expect(request).toHaveBeenCalledOnce()
      expect(print).not.toHaveBeenCalled()
    } finally {
      request.mockRestore()
      print.mockRestore()
      machineManager.currentMachine = previous
    }
  })

  it('selects the printer and requests a binary STL in millimeters for Make', async () => {
    const { machineManager, rustContext } = worldWithoutEngine
    const previous = machineManager.currentMachine
    const machine: ModelingCommandSchema['Make']['machine'] = {
      id: 'printer',
      hardware_configuration: { type: 'none' },
      machine_type: 'fused_deposition',
      make_model: {},
      state: { state: 'idle' },
    }
    const loading = vi.spyOn(toast, 'loading').mockReturnValue('make-test')
    const request = vi
      .spyOn(rustContext, 'export')
      .mockImplementation(async () => {
        expect(machineManager.currentMachine).toBe(machine)
        return undefined
      })
    try {
      await makeModel({
        current: () => true,
        signal: new AbortController().signal,
        input: { machine, machineManager, rustContext },
      })
      expect(request).toHaveBeenCalledOnce()
      expect(request.mock.calls[0]?.[0]).toMatchObject({
        type: 'stl',
        storage: 'binary',
        units: 'mm',
        selection: { type: 'default_scene' },
      })
    } finally {
      request.mockRestore()
      loading.mockRestore()
      machineManager.currentMachine = previous
    }
  })

  async function exportFormat(
    data: ModelingCommandSchema['Export'],
    execState: ExecState = emptyExecState()
  ) {
    const world = worldWithoutEngine
    const program = assertParse(
      '@settings(kclVersion = 3.0)\nvalue = 1',
      world.instance
    )
    const hasErrors = vi
      .spyOn(world.kclManager, 'hasErrors')
      .mockReturnValue(false)
    const ast = vi
      .spyOn(world.kclManager, 'ast', 'get')
      .mockReturnValue(program)
    const execution = vi
      .spyOn(world.kclManager, 'execState', 'get')
      .mockReturnValue(execState)
    const previousGraph = world.kclManager.artifactGraph
    world.kclManager.execState.artifactGraph = execState.artifactGraph
    const exportRequest = vi
      .spyOn(world.rustContext, 'export')
      .mockResolvedValue(undefined)
    const loading = vi
      .spyOn(toast, 'loading')
      .mockReturnValue('schema-export-test')
    try {
      await exportModel({
        current: () => true,
        input: {
          data,
          kclManager: world.kclManager,
          rustContext: world.rustContext,
          fileName: 'model.step',
        },
        signal: new AbortController().signal,
      })
      expect(exportRequest).toHaveBeenCalledOnce()
      return exportRequest.mock.calls[0]?.[0]
    } finally {
      loading.mockRestore()
      exportRequest.mockRestore()
      world.kclManager.execState.artifactGraph = previousGraph
      execution.mockRestore()
      ast.mockRestore()
      hasErrors.mockRestore()
    }
  }

  const schemas: ModelingCommandSchema['Export']['schema'][] = [
    ...Object.values(StepSchema),
    undefined,
  ]
  it.each(schemas)(
    'requests schema %s while preserving export units and orientation',
    async (schema) => {
      expect(
        await exportFormat({ type: 'step', schema, up: 'y', scale: 'in' })
      ).toEqual({
        type: 'step',
        schema: schema ?? 'ap242',
        units: 'in',
        coords: {
          forward: { axis: 'z', direction: 'positive' },
          up: { axis: 'y', direction: 'positive' },
        },
        views: {},
      })
    }
  )

  it.each(['step', 'gltf'] as const)(
    'sends the named views from the paired Rust result when exporting %s',
    async (type) => {
      const artifact: Extract<Artifact, { type: 'namedView' }> = {
        type: 'namedView',
        id: 'view',
        name: 'Inspection',
        declaringModuleId: 0,
        baseline: 'hide',
        showIds: [],
        hideIds: [],
        camera: {
          look: { type: 'oriented', orientation: 'front' },
          target: null,
          distance: 20,
          projection: 'orthographic',
        },
        codeRef: {
          range: [0, 0, 0],
          nodePath: { steps: [] },
          pathToNode: [],
        },
      }
      const mockArtifact = {
        ...artifact,
        name: 'Mock only',
        baseline: 'show' as const,
      }
      const modulePath = { type: 'Main' } as const
      const execState: ExecState = {
        ...emptyExecState(),
        artifactGraph: new Map([[mockArtifact.id, mockArtifact]]),
        namedViews: {
          artifacts: new Map([[artifact.id, artifact]]),
          filenames: { 0: modulePath },
          batch: {
            defaultView: {},
            namedViews: [
              {
                info: {
                  artifactId: artifact.id,
                  name: artifact.name,
                  moduleId: 0,
                  modulePath,
                },
                cameraIntent: {
                  ...artifact.camera,
                  look: { type: 'oriented', orientation: 'top' },
                },
                visibility: { 'engine-visible': false, 'engine-hidden': true },
              },
            ],
            failures: [],
          },
        },
      }

      const format = await exportFormat({ type }, execState)
      expect(format).toMatchObject({
        type,
        views: {
          Inspection: {
            vantage: { x: 0, y: 0, z: 20 },
            target: { x: 0, y: 0, z: 0 },
            up: { x: 0, y: 1, z: 0 },
            projection: { type: 'orthographic' },
            baseline: 'hide',
            except_ids: ['engine-visible'],
          },
        },
      })
      expect(
        format && 'views' in format ? Object.keys(format.views ?? {}) : []
      ).toEqual(['Inspection'])
    }
  )

  const otherFormats: ModelingCommandSchema['Export']['type'][] = [
    'gltf',
    'obj',
    'stl',
    'ply',
    'fbx',
  ]
  it.each(otherFormats)(
    'omits a stale STEP schema when exporting %s',
    async (type) => {
      const format = await exportFormat({ type, schema: StepSchema.Ap214 })
      expect(format).toMatchObject({ type })
      expect(format).not.toHaveProperty('schema')
    }
  )
})

describe('modelingMachine.test.ts', () => {
  const toastErrorSpy = vi.spyOn(toast, 'error').mockImplementation(() => '')

  // Add this function before the test cases
  // Utility function to wait for a condition to be met
  const waitForCondition = async (
    condition: () => boolean,
    timeout = GLOBAL_TIMEOUT_FOR_MODELING_MACHINE,
    interval = 100
  ) => {
    const startTime = Date.now()

    while (Date.now() - startTime < timeout) {
      try {
        if (condition()) {
          return true
        }
      } catch {
        // Ignore errors, keep polling
      }

      // Wait for the next interval
      await new Promise((resolve) => setTimeout(resolve, interval))
    }

    // Last attempt before failing
    return condition()
  }

  describe('modeling controller', () => {
    describe('when initialized', () => {
      it('should start in the idle state', async () => {
        const contextCopied = createTestModelingContext({
          kclManager: kclManagerInThisFile,
          rustContext: rustContextInThisFile,
          wasmInstance: instanceInThisFile,
          engineCommandManager: engineCommandManagerInThisFile,
          commandBarActor: commandBarActorInThisFile,
          machineManager: machineManagerInThisFile,
        })
        contextCopied.engineCommandManager = engineCommandManagerInThisFile

        const actor = createModelingSession(contextCopied).start()
        const state = actor.phase.peek()

        // The machine should start in the idle state
        expect(state).toBe('idle')
      })
    })
    describe('command selection synchronization', () => {
      describe.each(['Fillet', 'Chamfer'] as const)('%s', (command) => {
        it.each(['submitted', 'reselected', 'edited', 'rejected'])(
          'drops only consumed edges after a new cut (%s)',
          async (scenario) => {
            const world = worldWithoutEngine
            const input = createTestModelingContext({
              ...world,
              wasmInstance: world.instance,
            })
            const primitive = {
              type: 'enginePrimitive',
              primitiveType: 'edge',
              primitiveIndex: 0,
              entityId: 'used-edge',
            } as const
            const otherPrimitive = { ...primitive, entityId: 'unused-edge' }
            const selection: Selections = {
              graphSelections: [
                { entityRef: { type: 'edge', side_faces: ['wall', 'cap'] } },
              ],
              otherSelections: [primitive],
            }
            const other = {
              type: 'edge' as const,
              side_faces: ['opposite', 'cap'],
            }
            const before = structuredClone(selection)
            before.graphSelections.push({ entityRef: other })
            before.otherSelections.push(otherPrimitive)
            const size = await stringToKclExpression('2', world.rustContext)
            if (!('valueAst' in size)) throw new Error('Expected a dimension')
            const run = vi
              .spyOn(modelingCommandCodemods[command], 'run')
              .mockImplementation(() =>
                scenario === 'rejected'
                  ? new Error('Invalid dimension')
                  : { modifiedAst: world.kclManager.ast, pathToNode: [] }
              )
            const apply = vi
              .spyOn(workflows, 'updateModelingState')
              .mockResolvedValue()
            const actor = createModelingSession(input).start()
            actor.send({
              type: 'Set selection',
              data: {
                selectionType: 'mirrorCodeMirrorSelections',
                selection: before,
              },
            })
            try {
              const nodeToEdit = scenario === 'edited' ? [] : undefined
              actor.send(
                command === 'Fillet'
                  ? {
                      type: command,
                      data: { selection, radius: size, nodeToEdit },
                    }
                  : {
                      type: command,
                      data: { selection, length: size, nodeToEdit },
                    }
              )
              expect(actor.idle.peek()).toBe(false)
              const fresh = structuredClone(selection)
              if (scenario === 'reselected') {
                actor.send({
                  type: 'Set selection',
                  data: {
                    selectionType: 'mirrorCodeMirrorSelections',
                    selection: fresh,
                  },
                })
              }
              await actor.settle()
              expect(run).toHaveBeenCalledOnce()
              expect(apply).toHaveBeenCalledTimes(
                scenario === 'rejected' ? 0 : 1
              )
              if (scenario === 'submitted') {
                expect(actor.selection.peek().graphSelections).toEqual([
                  { entityRef: other },
                ])
                expect(actor.selection.peek().otherSelections).toEqual([
                  otherPrimitive,
                ])
              } else {
                expect(actor.selection.peek()).toBe(
                  scenario === 'reselected' ? fresh : before
                )
              }
            } finally {
              actor.stop()
              apply.mockRestore()
              run.mockRestore()
            }
          }
        )
      })
    })

    describe('selection synchronization', () => {
      it('synchronizes default plane selection with the engine and editor', () => {
        const body = 'body001 = extrude(region001, length = 10)'
        const code = body + '\n// More code follows'
        const dispatch = vi.fn()
        const revealCodeSelection = vi.fn()
        const sendSceneCommand = vi.fn().mockResolvedValue(undefined)
        const context = {
          selectionRanges: {
            graphSelections: [
              {
                entityRef: { type: 'solid3d', solid3d_id: 'body-id' },
                codeRef: { range: [0, body.length, 0], pathToNode: [] },
              },
            ],
            otherSelections: [],
          },
          selectionEditor: {
            artifactGraph: new Map(),
            code,
            source: { dispatch, revealCodeSelection },
            isShiftDown: false,
          },
          fields: {
            hidePlanes: vi.fn().mockResolvedValue(undefined),
            isShiftDown: false,
            sceneEntitiesManager: { activeSegments: {} },
            sceneInfra: {
              resetMouseListeners: vi.fn(),
              setCallbacks: vi.fn(),
              camControls: {
                cancelSketchCameraTransition: vi.fn(),
                enablePan: true,
                enableRotate: true,
                syncDirection: 'engineToClient',
              },
            },
          },
          rustContext: {},
          engineCommandManager: {
            connection: { pingIntervalId: 1 },
            sendSceneCommand,
          },
          wasmInstance: {},
          commandBarActor: {},
          machineManager: {},
        } as any
        const actor = createModelingSession(context).start()
        actor.send({
          type: 'Set selection',
          data: {
            selectionType: 'mirrorCodeMirrorSelections',
            selection: context.selectionRanges,
          },
        })
        actor.send({
          type: 'Set selection',
          data: {
            selectionType: 'defaultPlaneSelection',
            selection: { name: 'XY', id: 'xy-plane-id' },
          },
        })

        expect(actor.selection.peek()).toEqual({
          graphSelections: [],
          otherSelections: [{ name: 'XY', id: 'xy-plane-id' }],
        })
        expect(dispatch).toHaveBeenCalledWith({
          selection: expect.objectContaining({
            main: expect.objectContaining({ head: code.length }),
          }),
        })
        expect(sendSceneCommand.mock.calls.map(([event]) => event.cmd)).toEqual(
          [
            { type: 'select_clear' },
            { type: 'select_add', entities: ['xy-plane-id'] },
          ]
        )

        expect(revealCodeSelection).not.toHaveBeenCalled()
        sendSceneCommand.mockClear()

        actor.send({
          type: 'Set selection',
          data: {
            selectionType: 'singleCodeCursor',
            selection: {
              entityRef: { type: 'solid3d', solid3d_id: 'body-id' },
              codeRef: {
                range: [0, body.length, 0],
                pathToNode: [],
              },
            },
          },
        })

        expect(actor.selection.peek()).toEqual({
          graphSelections: [
            {
              entityRef: { type: 'solid3d', solid3d_id: 'body-id' },
              codeRef: {
                range: [0, body.length, 0],
                pathToNode: [],
              },
            },
          ],
          otherSelections: [],
        })
        expect(sendSceneCommand.mock.calls.map(([event]) => event.cmd)).toEqual(
          [
            {
              type: 'select_entity',
              entities: [{ type: 'solid3d', solid3d_id: 'body-id' }],
            },
          ]
        )
        expect(revealCodeSelection).toHaveBeenCalledWith(
          expect.objectContaining({
            main: expect.objectContaining({
              anchor: body.length,
              head: body.length,
            }),
          })
        )
        expect(dispatch).toHaveBeenLastCalledWith(
          expect.objectContaining({ scrollIntoView: true })
        )

        actor.send({
          type: 'Set selection',
          data: { selectionType: 'singleCodeCursor', selection: {} },
        })
        expect(dispatch).toHaveBeenLastCalledWith(
          expect.objectContaining({ scrollIntoView: false })
        )

        actor.stop()
      })
    })

    describe('modelingMachine sketch entry', () => {
      const invalidCode = `@settings(experimentalFeatures = allow)

sketch001 = sketch(on = YZ) {
  line1 = line(start = [var -4.23mm, var 0.9mm], end = [var 2.98mm, var 3.19mm])
  line2 = line(start = [var 2.98mm, var 3.19mm], end = [var 3.57mm, var -4.02mm])
  coincident([line1.end line2.start])
}`
      it('keeps invalid code intact when sketch creation is attempted with parse errors', async () => {
        const {
          instance,
          kclManager,
          rustContext,
          engineCommandManager,
          commandBarActor,
          machineManager,
        } = await buildTheWorldAndNoEngineConnection()

        kclManager.source.updateCodeEditor(invalidCode)

        expect(kclManager.hasParseErrors()).toBe(true)

        const newSketchSpy = vi.spyOn(rustContext, 'newSketch')

        const context = createTestModelingContext({
          kclManager,
          rustContext,
          wasmInstance: instance,
          engineCommandManager,
          commandBarActor,
          machineManager,
        })
        context.store.defaultUnit = { current: 'mm' } as any
        context.projectRef = { current: {} as any }

        const actor = createModelingSession(context).start()

        actor.send({ type: 'Enter sketch' })
        actor.send({
          type: 'Select sketch solve plane',
          data: 'test-plane-id',
        })

        await waitForCondition(() => toastErrorSpy.mock.calls.length > 0)
        await waitForCondition(() => actor.pickingPlane.peek())

        expect(newSketchSpy).not.toHaveBeenCalled()
        expect(kclManager.code).toBe(invalidCode)
        expect(actor.phase.peek()).toBe('pickingPlane')
        expect(toastErrorSpy).toHaveBeenCalledWith(
          'Unable to enter sketch while KCL has parse errors.'
        )
      })

      it('routes a cursor inside a sketch block segment to sketch solve edit', async () => {
        const pathToNode = [['body', '']] as any
        const sketchBlockCodeRef = {
          range: [0, 100, 0] as [number, number, number],
          pathToNode,
          nodePath: { steps: [] },
        }
        const segmentCodeRef = {
          range: [35, 85, 0] as [number, number, number],
          pathToNode,
          nodePath: { steps: [] },
        }
        const sketchBlock: Extract<Artifact, { type: 'sketchBlock' }> = {
          type: 'sketchBlock',
          id: 'sketch-block-1',
          codeRef: sketchBlockCodeRef,
          planeId: 'plane-1',
          sketchId: 7,
          visualEditingDisabled: false,
        }
        const path: Artifact = {
          type: 'path',
          subType: 'sketch',
          id: 'path-1',
          codeRef: sketchBlockCodeRef,
          planeId: 'plane-1',
          segIds: ['segment-1'],
          trajectorySweepId: null,
          consumed: false,
          sketchBlockId: sketchBlock.id,
        }
        const segment: Artifact = {
          type: 'segment',
          id: 'segment-1',
          pathId: path.id,
          edgeIds: [],
          commonSurfaceIds: [],
          codeRef: segmentCodeRef,
        }
        const artifactGraph: ArtifactGraph = new Map()
        artifactGraph.set(sketchBlock.id, sketchBlock)
        artifactGraph.set(path.id, path)
        artifactGraph.set(segment.id, segment)

        const context = {
          selectionRanges: {
            graphSelections: [
              {
                artifact: segment,
                codeRef: {
                  range: [45, 45, 0],
                  pathToNode,
                },
              },
            ],
            otherSelections: [],
          },
          geometry: { artifactGraph },
          results: { artifactGraph },
          fields: {
            artifactGraph,
            hidePlanes: vi.fn().mockResolvedValue(undefined),
            showPlanes: vi.fn().mockResolvedValue(undefined),
            sceneInfra: {
              animate: vi.fn(),
              resetMouseListeners: vi.fn(),
              setCallbacks: vi.fn(),
              camControls: {
                cancelSketchCameraTransition: vi.fn(),
                enablePan: true,
                enableRotate: true,
                syncDirection: 'engineToClient',
              },
            },
          },
          rustContext: {},
          engineCommandManager: {},
          wasmInstance: {},
          commandBarActor: {},
          machineManager: {},
        } as any

        let receivedInput: any
        let actorStarted = false
        const machine: Partial<ModelingServices> = {
          editSketch: async ({ input }) => {
            receivedInput = input
            actorStarted = true
            return await new Promise<any>(() => {})
          },
        }

        const actor = createModelingSession(context, machine).start()
        actor.send({
          type: 'Set selection',
          data: {
            selectionType: 'mirrorCodeMirrorSelections',
            selection: context.selectionRanges,
          },
        })
        actor.send({ type: 'Enter sketch' })

        await waitForCondition(() => actorStarted)

        expect(actor.phase.peek()).toBe('animating to existing sketch solve')
        expect(receivedInput).toEqual(
          expect.objectContaining({
            artifactId: sketchBlock.id,
          })
        )

        actor.stop()
      })

      const createSketchPlaneSelectionContext = ({
        artifactGraph = new Map(),
      }: {
        artifactGraph?: Map<unknown, unknown>
      } = {}) => {
        const fields = {
          artifactGraph,
          hasErrors: vi.fn(() => false),
          hidePlanes: vi.fn().mockResolvedValue(undefined),
          setCopilotEnabled: vi.fn(),
          selectionFilter: { value: [] },
          engineCommandManager: {
            sendSceneCommand: vi.fn().mockResolvedValue(undefined),
          },
          showPlanes: vi.fn().mockResolvedValue(undefined),
          sceneInfra: {
            animate: vi.fn(),
            stop: vi.fn(),
            resetMouseListeners: vi.fn(),
            setCallbacks: vi.fn(),
            camControls: {
              cancelSketchCameraTransition: vi.fn(),
              enablePan: true,
              enableRotate: true,
              syncDirection: 'engineToClient',
            },
          },
        }
        return {
          geometry: fields,
          sketchModel: fields,
          selectionEditor: fields,
          results: fields,
          fields,
          rustContext: {},
          engineCommandManager: {},
          wasmInstance: {},
          commandBarActor: {},
          machineManager: {},
        }
      }

      it('ignores an earlier sketch result after cancellation and a new plane request', async () => {
        const first =
          Promise.withResolvers<Awaited<ReturnType<typeof beginSketch>>>()
        const second =
          Promise.withResolvers<Awaited<ReturnType<typeof beginSketch>>>()
        const requests: AbortSignal[] = []
        const openSketch = vi.fn()
        const logic: Partial<ModelingServices> = {
          openSketch,
          beginSketch: ({ signal }) => {
            requests.push(signal)
            return requests.length === 1 ? first.promise : second.promise
          },
        }
        const actor = createModelingSession(
          createSketchPlaneSelectionContext() as any,
          logic
        ).start()
        function enter() {
          actor.send({ type: 'Enter sketch', data: { forceNewSketch: true } })
          actor.send({ type: 'Select sketch solve plane', data: 'plane' })
        }
        try {
          enter()
          actor.send({ type: 'Cancel' })
          enter()
          expect(requests[0].aborted).toBe(true)
          first.resolve({
            plane: {
              type: 'defaultPlane',
              plane: 'XY',
              planeId: 'plane',
              zAxis: [0, 0, 1],
              yAxis: [0, 1, 0],
            },
            sketchSolveId: 1,
            initialSceneGraphDelta: dummyInitSketchGraphDelta,
          })
          await new Promise((resolve) => setTimeout(resolve, 0))
          expect(openSketch).not.toHaveBeenCalled()
          expect(actor.phase.peek() === 'animating to sketch solve mode').toBe(
            true
          )
        } finally {
          actor.stop()
        }
        expect(requests[1].aborted).toBe(true)
      })

      it('shows default planes again when canceling sketch plane selection on a blank scene', async () => {
        const context = createSketchPlaneSelectionContext()

        const actor = createModelingSession(context as any).start()

        actor.send({
          type: 'Enter sketch',
          data: { forceNewSketch: true },
        })

        await waitForCondition(() => actor.pickingPlane.peek())

        actor.send({ type: 'Cancel' })

        await waitForCondition(() => {
          return actor.phase.peek() === 'showingPlanes'
        })

        expect(context.fields.hidePlanes).toHaveBeenCalled()
        expect(context.fields.showPlanes).toHaveBeenCalledTimes(2)

        actor.stop()
      })

      it('hides default planes when canceling sketch plane selection with geometry present', async () => {
        const context = {
          ...createSketchPlaneSelectionContext({
            artifactGraph: new Map([['artifact-id', {}]]),
          }),
        }

        const actor = createModelingSession(context as any).start()

        actor.send({
          type: 'Enter sketch',
          data: { forceNewSketch: true },
        })

        await waitForCondition(() => actor.pickingPlane.peek())

        actor.send({ type: 'Cancel' })

        await waitForCondition(() => {
          return actor.phase.peek() === 'idle'
        })

        expect(context.fields.hidePlanes).toHaveBeenCalled()
        expect(context.fields.showPlanes).toHaveBeenCalledTimes(1)

        actor.stop()
      })
    })

    it.each([
      { projection: 'perspective', retired: false },
      { projection: 'orthographic', retired: false },
      { projection: 'perspective', retired: true },
      { projection: 'orthographic', retired: true },
    ] as const)(
      'cleans up a disconnected sketch with $projection (scene retired: $retired)',
      async ({ projection, retired }) => {
        const {
          instance,
          kclManager,
          rustContext,
          engineCommandManager,
          commandBarActor,
          machineManager,
        } = await buildTheWorldAndNoEngineConnection()
        kclManager.sceneInfra.renderer.clear = vi.fn()
        toastErrorSpy.mockClear()
        const context = createTestModelingContext({
          kclManager,
          rustContext,
          wasmInstance: instance,
          engineCommandManager,
          commandBarActor,
          machineManager,
        })
        const settings =
          kclManager.rustContext.settingsActor.getSnapshot().context
        settings.modeling.cameraProjection.user = projection
        context.store.defaultUnit = settings.modeling.defaultUnit
        context.store.cameraProjection = settings.modeling.cameraProjection
        kclManager.sceneInfra.camControls.camera.position.set(0, -10, 10)
        const plane: DefaultPlane = {
          type: 'defaultPlane',
          plane: 'XY',
          planeId: 'test-plane-id',
          zAxis: [0, 0, 1],
          yAxis: [0, 1, 0],
        }
        const machine: Partial<ModelingServices> = {
          beginSketch: async (): Promise<{
            plane: DefaultPlane | ExtrudeFacePlane | OffsetPlane
            sketchSolveId: number
            initialSceneGraphDelta: SceneGraphDelta
          }> => ({
            plane,
            sketchSolveId: 1,
            initialSceneGraphDelta: dummyInitSketchGraphDelta,
          }),
        }
        let current = true
        context.isSceneCurrent = () => current
        const actor = createModelingSession(context, machine).start()
        try {
          actor.send({ type: 'Enter sketch' })
          actor.send({
            type: 'Select sketch solve plane',
            data: 'test-plane-id',
          })
          await actor.until((phase) => phase === 'sketching')
          current = !retired
          const controls = kclManager.sceneInfra.camControls
          const restore = vi.spyOn(
            controls,
            projection === 'perspective'
              ? 'snapToPerspectiveBeforeHandingBackControlToEngine'
              : 'disableSketchMode'
          )
          const execute = vi.spyOn(kclManager, 'executeCode')
          toastErrorSpy.mockClear()
          actor.send({ type: 'Exit sketch' })
          await actor.until(
            () =>
              actor.idle.peek() ||
              toastErrorSpy.mock.calls.some(
                ([message]) =>
                  message ===
                  'Camera command sketch_mode_disable was not acknowledged'
              )
          )
          expect(actor.idle.peek()).toBe(true)
          expect(kclManager.sceneInfra.camControls.enableRotate).toBe(true)
          expect(kclManager.sceneInfra.camControls.enablePan).toBe(true)
          expect(kclManager.sceneInfra.camControls.syncDirection).toBe(
            'engineToClient'
          )
          if (retired) {
            expect(restore).not.toHaveBeenCalled()
            expect(execute).not.toHaveBeenCalled()
          } else {
            expect(toastErrorSpy).toHaveBeenCalledWith(
              'Camera command sketch_mode_disable was not acknowledged'
            )
          }
          expect(actor.sketch.peek()).toBeUndefined()
        } finally {
          actor.stop()
          kclManager.close()
        }
      }
    )

    it('disables camera orbit controls in sketch solve mode', async () => {
      const {
        instance,
        kclManager,
        rustContext,
        engineCommandManager,
        commandBarActor,
        machineManager,
      } = await buildTheWorldAndNoEngineConnection()

      const context = createTestModelingContext({
        kclManager,
        rustContext,
        wasmInstance: instance,
        engineCommandManager,
        commandBarActor,
        machineManager,
      })
      context.store.defaultUnit = { current: 'mm' } as any
      context.projectRef = { current: {} as any }

      const machine: Partial<ModelingServices> = {
        beginSketch: async () => ({
          plane: {
            type: 'defaultPlane',
            plane: 'XY',
            planeId: 'test-plane-id',
            zAxis: [0, 0, 1],
            yAxis: [0, 1, 0],
            origin: [0, 0, 0],
          } as any,
          sketchSolveId: 1,
          initialSceneGraphDelta: dummyInitSketchGraphDelta,
        }),
      }

      const actor = createModelingSession(context, machine).start()

      actor.send({ type: 'Enter sketch' })
      actor.send({
        type: 'Select sketch solve plane',
        data: 'test-plane-id',
      })

      await waitForCondition(() => {
        return actor.phase.peek() === 'sketching'
      })

      expect(kclManager.sceneInfra.camControls.enableRotate).toBe(false)
      expect(kclManager.sceneInfra.camControls.syncDirection).toBe(
        'clientToEngine'
      )
    })
  })
})

describe('positionLocalSketchSolveCamera', () => {
  it('orients the sketch before aiming the camera at it', async () => {
    const order: string[] = []
    const sketchSolveGroup = {}
    const plane: DefaultPlane = {
      type: 'defaultPlane',
      plane: 'XZ',
      planeId: 'plane-id',
      zAxis: [0, -1, 0],
      yAxis: [0, 0, 1],
    }
    const initSketchSolveEntityOrientation = vi.fn(() => {
      order.push('orient sketch')
    })
    const transitionToSketch = vi.fn(async () => {
      order.push('aim camera')
    })
    const signal = new AbortController().signal

    await positionLocalSketchSolveCamera(
      {
        sceneEntitiesManager: {
          sketchSolveGroup,
          initSketchSolveEntityOrientation,
        },
        sceneInfra: { camControls: { transitionToSketch } },
      } as unknown as Parameters<typeof positionLocalSketchSolveCamera>[0],
      plane,
      signal
    )

    expect(order).toEqual(['orient sketch', 'aim camera'])
    expect(initSketchSolveEntityOrientation).toHaveBeenCalledWith(plane)
    expect(transitionToSketch).toHaveBeenCalledWith(sketchSolveGroup, signal)
  })
})
