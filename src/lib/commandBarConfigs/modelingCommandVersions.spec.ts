import { deferOperation } from '@src/lib/commands/operation'
import { runCommand } from '@src/lib/commands/operation'
import { modelingDialogTarget } from '@src/lib/kcl/machine/dialogTarget'
import type { ModelingCommands } from '@src/lib/kcl/modeling/dialogContext'
import { createModelingSession } from '@src/lib/kcl/modeling/sessionController'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@src/lib/boot', () => ({ useApp: vi.fn() }))
import { assertParse, recast } from '@src/lang/wasm'
import { codeRefFromRange } from '@src/lang/std/artifactGraph'
import { isErr } from '@src/lib/trap'
import type { Selections } from '@src/machines/modelingSharedTypes'
import { runModelingCodemod } from '@src/lang/modifyAst/modelingCodemod'
import { modelingCommandCodemods } from '@src/lib/commandBarConfigs/modelingCommandCodemods'
import {
  modelingCommandConfig,
  type ModelingCommandSchema,
} from '@src/lib/commandBarConfigs/modelingCommandConfig'
import { defineCommand } from '@src/lib/commands/defineCommand'
import { isArray } from '@src/lib/utils'
import { MODE_MODELING_COMMAND_SCOPE } from '@src/registry/contracts/commands'
import { buildTheWorldAndNoEngineConnection } from '@src/unitTestUtils'

describe('modeling command KCL versions', () => {
  let world: Awaited<ReturnType<typeof buildTheWorldAndNoEngineConnection>>
  let actor: ReturnType<typeof createModelingSession>

  beforeEach(async () => {
    world = await buildTheWorldAndNoEngineConnection()
    await parseCode('@settings(kclVersion = 2.0)')
    actor = createModelingSession({
      ...world,
      wasmInstance: world.instance,
    }).start()
  })

  afterEach(() => {
    actor.stop()
    world.commandBar.dispose()
    world.settingsActor.stop()
  })

  async function parseCode(code: string) {
    world.kclManager.source.updateCodeEditor(code, {
      shouldExecute: false,
      shouldWriteToDisk: false,
    })
    return world.kclManager.hasParseErrors() ? null : world.kclManager.ast
  }

  function viewTarget() {
    return modelingDialogTarget(actor, {
      machineManager: world.machineManager,
      fields: world.fields,
      results: world.results,
      wasmInstance: world.instance,
      store: {},
    })
  }
  function command(name: 'Fillet' | 'Sweep', send = vi.fn()) {
    const target = viewTarget()
    const result = defineCommand<ModelingCommands, ModelingCommandSchema>({
      groupId: 'modeling',
      type: name,
      target,
      reviewInputs: () => ({
        connected: world.engineCommandManager.connection?.connected ?? false,
        ast: world.kclManager.ast,
        code: world.kclManager.code,
        artifactGraph: world.kclManager.artifactGraph,
        variables: world.kclManager.variables,
        fileSettings: world.kclManager.fileSettings,
        engineCommandManager: world.engineCommandManager,
        rustContext: world.rustContext,
      }),
      operation: deferOperation(send),
      commandBarConfig: modelingCommandConfig,
      defaultScopes: [MODE_MODELING_COMMAND_SCOPE],
      showExperimentalCommands: true,
    })
    if (!result || isArray(result)) throw new Error('Expected a single command')
    return result
  }

  it('hides unavailable fields without removing authored edit arguments', async () => {
    await parseCode('@settings(kclVersion = 3.0)')
    const send = vi.fn()
    const sweep = command('Sweep', send)
    expect(sweep.args).not.toHaveProperty('relativeTo')
    expect(sweep.args).not.toHaveProperty('version')
    world.commandBar.send({ type: 'Open' })
    world.commandBar.send({
      type: 'Select command',
      data: {
        command: sweep,
        argDefaultValues: {
          nodeToEdit: [],
          version: '1',
          relativeTo: 'TRAJECTORY',
        },
      },
    })
    const values = world.commandBar.context.peek().argumentsToSubmit
    await runCommand(sweep, values)
    expect(send).toHaveBeenCalledWith({
      type: 'Sweep',
      data: expect.objectContaining({
        nodeToEdit: [],
        version: '1',
        relativeTo: 'TRAJECTORY',
      }),
    })
  })

  it('filters fields using the last parsed version and resets on parse failure or clear', async () => {
    const version = world.kclManager.kclProgramVersionSignal
    expect(version.value).toBe('2.0')
    const fillet = command('Fillet')
    expect(fillet.args).toHaveProperty('version')
    expect(fillet.args).not.toHaveProperty('tangentChain')

    world.kclManager.source.updateCodeEditor('@settings(kclVersion = 3.0)', {
      shouldExecute: false,
      shouldWriteToDisk: false,
    })

    expect(version.value).toBe('3.0')
    const v3Args = command('Fillet').args
    expect(v3Args).not.toHaveProperty('version')
    expect(v3Args).toHaveProperty('tangentChain')
    expect(await parseCode('@settings(kclVersion = 3.0)\nx =')).toBeNull()
    expect(version.value).toBeNull()
    const unknownVersionArgs = command('Fillet').args
    expect(unknownVersionArgs).toHaveProperty('radius')
    expect(unknownVersionArgs).not.toHaveProperty('version')
    expect(unknownVersionArgs).not.toHaveProperty('tangentChain')
    await parseCode('@settings(kclVersion = 3.0)')
    expect(version.value).toBe('3.0')
    await parseCode('answer = ')
    expect(version.value).toBeNull()
  })

  it.each(['2.0', '3.0'])(
    'generates supported Sweep defaults in KCL %s',
    async (version) => {
      const code = `@settings(kclVersion = ${version})
profile = sketch(on = XY) {
  circle1 = circle(center = [0, 0], radius = 1)
}
trajectory = sketch(on = XZ) {
  line1 = line(start = [0, 0], end = [0, 10])
}`
      const ast = assertParse(code, world.instance)
      const selection = (index: number): Selections => {
        const node = ast.body[index]
        return {
          graphSelections: [
            { codeRef: codeRefFromRange([node.start, node.end, 0], ast) },
          ],
          otherSelections: [],
        }
      }
      const result = await runModelingCodemod({
        codemod: modelingCommandCodemods.Sweep,
        commandArgs: { sketches: selection(0), path: selection(1) },
        kclManager: world.kclManager,
        wasmInstance: world.instance,
        sourceSnapshot: { code, ast },
      })
      if (isErr(result)) throw result
      const generated = recast(result.modifiedAst, world.instance)
      expect(generated).toContain('sweep(')
      if (version === '2.0') expect(generated).toContain('version = 2')
      else expect(generated).not.toContain('version =')
    }
  )
  it('reads Make defaults and availability from the current printer list of the view', () => {
    const config = modelingCommandConfig.Make
    const arg = config && !isArray(config) ? config.args?.machine : undefined
    if (
      arg?.inputType !== 'options' ||
      typeof arg.options !== 'function' ||
      typeof arg.defaultValue !== 'function'
    )
      throw new Error('Expected dynamic printer options')
    const printer = {
      id: 'printer',
      make_model: { model: 'Model' },
      hardware_configuration: { type: 'none' },
      machine_type: 'fused_deposition',
      state: { state: 'idle' },
    } as const
    const context = world.commandBar.context.peek()
    expect(arg.options(context)).toEqual([])
    const target = viewTarget().peek()
    world.machineManager.machinesSignal.value = [printer]
    expect(arg.defaultValue(context, target)).toBe(printer)
    expect(arg.options(context, target)).toMatchObject([
      { disabled: false, value: printer },
    ])
    world.machineManager.machinesSignal.value = [
      { ...printer, state: { state: 'running' } },
    ]
    expect(arg.options(context, target)).toMatchObject([{ disabled: true }])
  })
})
