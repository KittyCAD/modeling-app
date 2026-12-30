import { signal } from '@preact/signals-core'
import { partialFixture } from '@src/test-setup/partialFixture'
import { defineCommandSet } from '@src/lib/commands/defineCommandSet'
import type {
  ModelingCommands,
  ModelingDialogContext,
} from '@src/lib/kcl/modeling/dialogContext'
import type { ModelingCommandSchema } from '@src/lib/commandBarConfigs/modelingCommandConfig'
import { deferOperation } from '@src/lib/commands/operation'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  initializeArguments,
  resolveArguments,
} from '@src/components/ModelingDialog/arguments'
import { assertParse } from '@src/lang/wasm'
import { modelingCommandConfig } from '@src/lib/commandBarConfigs/modelingCommandConfig'
import { isArray } from '@src/lib/utils'
import type { Command } from '@src/lib/commandTypes'
import type { Selections } from '@src/machines/modelingSharedTypes'
import { GLOBAL_COMMAND_SCOPES } from '@src/registry/contracts/commands'
import {
  assertNotErr,
  buildTheWorldAndNoEngineConnection,
} from '@src/unitTestUtils'

function faceSelection(entityId: string): Selections {
  return {
    graphSelections: [],
    otherSelections: [
      {
        type: 'enginePrimitive',
        entityId,
        primitiveType: 'face',
        primitiveIndex: 0,
      },
    ],
  }
}

describe('modeling dialog arguments', () => {
  let world: Awaited<ReturnType<typeof buildTheWorldAndNoEngineConnection>>

  beforeAll(async () => {
    world = await buildTheWorldAndNoEngineConnection()
  })

  afterAll(() => {
    world.commandBar.dispose()
    world.settingsActor.stop()
    world.engineCommandManager.tearDown({
      route: 'user-requested',
      initiatedBy: 'client',
    })
  })

  it.each([
    ['Translate', { x: undefined, z: '5' }, { x: '5' }],
    [
      'Rotate',
      { axis: undefined, angle: undefined, pitch: '90' },
      { axis: 'Z', angle: '45deg' },
    ],
  ] as const)(
    'keeps omitted %s arguments empty on edit',
    async (name, edited, defaults) => {
      const config = modelingCommandConfig[name]
      if (!config || isArray(config))
        throw new Error('Expected a transform command')
      const [selectedCommand] = defineCommandSet<
        ModelingCommands,
        ModelingCommandSchema
      >({
        groupId: 'modeling',
        commandBarConfig: { [name]: config },
        scopes: GLOBAL_COMMAND_SCOPES,
        operation: deferOperation(() => undefined),
        target: signal(
          partialFixture<ModelingDialogContext>({
            results: world.kclManager,
            wasmInstance: world.instance,
          })
        ),
        reviewInputs: () => {
          throw new Error('Initializing arguments must not start review')
        },
        forceDisable: false,
        showExperimentalCommands: true,
      })
      if (!selectedCommand) throw new Error('Missing transform command')
      const initialize = (argumentsToSubmit: Record<string, unknown>) =>
        initializeArguments({
          ...world.commandBar.context.peek(),
          selectedCommand,
          argumentsToSubmit,
        })

      expect(await initialize({})).toMatchObject(defaults)
      expect(
        await initialize({ nodeToEdit: ['body', 0], ...edited })
      ).toMatchObject(edited)
    }
  )

  async function resolve(
    args: NonNullable<Command['args']>,
    draft: Record<string, unknown>,
    existing: Record<string, unknown> = {}
  ) {
    const command: Command = {
      name: 'Test command',
      groupId: 'modeling',
      scopes: GLOBAL_COMMAND_SCOPES,
      useModelingDialog: true,
      needsReview: false,
      operation: deferOperation(() => undefined),
      args,
    }
    return resolveArguments(
      {
        ...world.commandBar.context.peek(),
        selectedCommand: command,
        argumentsToSubmit: existing,
      },
      draft,
      world.rustContext,
      assertParse('@settings(kclVersion = 3.0)\nvalue = 1', world.instance)
    )
  }

  it('drops inactive creation drafts but preserves static metadata', async () => {
    const result = await resolve(
      {
        name: { inputType: 'string', required: true },
        inactive: {
          inputType: 'kcl',
          required: true,
          hidden: () => true,
        },
        metadata: {
          inputType: 'string',
          required: false,
          hidden: true,
        },
      },
      {
        name: 'Example',
        inactive: 'invalid expression(',
      },
      {
        metadata: 'keep me',
        undeclaredMetadata: 'keep me too',
      }
    )

    expect(result).toEqual({
      name: 'Example',
      inactive: undefined,
      metadata: 'keep me',
      undeclaredMetadata: 'keep me too',
    })
  })

  it('preserves hidden edit metadata and original read-only selections', async () => {
    const original = faceSelection('original')
    const replacement = faceSelection('replacement')
    const nodeToEdit = ['body', 0]

    const result = await resolve(
      {
        selection: {
          inputType: 'selection',
          required: true,
          multiple: false,
          // Preserve existing references even when the creation collector
          // accepts a different selection type.
          selectionTypes: ['segment'],
        },
        hiddenMetadata: {
          inputType: 'kcl',
          required: true,
          hidden: () => true,
        },
      },
      { selection: replacement },
      {
        nodeToEdit,
        selection: original,
        hiddenMetadata: 'preserve this without parsing(',
      }
    )

    assertNotErr(result)
    expect(result.nodeToEdit).toEqual(nodeToEdit)
    expect(result.hiddenMetadata).toBe('preserve this without parsing(')
    expect(result.selection).toBe(original)
  })

  it('validates visible inputs and omits blank optional values', async () => {
    const args = {
      amount: { inputType: 'kcl', required: true },
      optional: { inputType: 'kcl', required: false },
    } satisfies NonNullable<Command['args']>

    expect(await resolve(args, { amount: ' ', optional: '' })).toBeInstanceOf(
      Error
    )
    expect(await resolve(args, { amount: '5 +', optional: '' })).toBeInstanceOf(
      Error
    )

    const result = await resolve(args, { amount: '5mm', optional: ' ' })

    assertNotErr(result)
    expect(result.amount).toMatchObject({
      valueText: '5mm',
      valueAst: { type: 'Literal' },
    })
    expect(result.optional).toBeUndefined()
  })
})
