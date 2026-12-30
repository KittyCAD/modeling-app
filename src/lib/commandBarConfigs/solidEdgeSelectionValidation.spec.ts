import type { ModelingDialogContext } from '@src/lib/kcl/modeling/dialogContext'
import { partialFixture } from '@src/test-setup/partialFixture'
import { deferOperation } from '@src/lib/commands/operation'
import { signal } from '@preact/signals-core'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { modelingCommandConfig } from '@src/lib/commandBarConfigs/modelingCommandConfig'
import type { Command } from '@src/lib/commandTypes'
import { defaultSelectionFilter } from '@src/lib/selectionFilterUtils'
import { isArray } from '@src/lib/utils'
import { createCommandBar } from '@src/lib/commands/commandBar'
import { GLOBAL_COMMAND_SCOPES } from '@src/registry/contracts/commands'
import type { Selections } from '@src/machines/modelingSharedTypes'
import { buildTheWorldAndNoEngineConnection } from '@src/unitTestUtils'

let world: Awaited<ReturnType<typeof buildTheWorldAndNoEngineConnection>>
beforeAll(async () => {
  world = await buildTheWorldAndNoEngineConnection()
})
afterAll(() => {
  world?.commandBar.dispose()
  world?.settingsActor.stop()
})

const viewportEdge: Selections = {
  graphSelections: [
    {
      entityRef: { type: 'edge', side_faces: ['wall', 'cap'] },
      engineTopologyFallback: { parentId: 'body', primitiveIndex: 19 },
    },
  ],
  otherSelections: [],
}
const codeSegment: Selections = {
  graphSelections: [
    {
      entityRef: {
        type: 'segment',
        segment_id: 'segment',
        path_id: 'path',
      },
    },
  ],
  otherSelections: [],
}

it.each([
  'GDT Straightness',
  'GDT Circularity',
  'GDT Cylindricity',
  'GDT Position',
  'GDT Profile',
  'GDT Distance',
  'GDT Perpendicularity',
  'GDT Angularity',
  'GDT Concentricity',
  'GDT Symmetry',
  'GDT Runout',
  'GDT Parallelism',
  'GDT Annotation',
] as const)(
  '%s picks solid edges and faces without overlapping sketch curves',
  (name) => {
    const config = modelingCommandConfig[name]
    if (!config || isArray(config)) throw new Error('Missing command config')
    const arg = config.args?.objects
    if (arg?.inputType !== 'selection') throw new Error('Missing objects input')
    const filter = arg.selectionFilter ?? defaultSelectionFilter
    expect(filter).toContain('edge')
    expect(filter).toContain('face')
    expect(filter).not.toContain('curve')
  }
)

// Run the real validation workflow so payload wrapping and command-bar transitions
// are covered without opening a browser or connecting to an engine.
describe.each(['Fillet', 'Chamfer', 'GDT Straightness'] as const)(
  '%s selection validation',
  (commandName) => {
    function setup() {
      const config = modelingCommandConfig[commandName]
      if (!config || isArray(config)) throw new Error('Missing command config')
      const selectionKey =
        commandName === 'GDT Straightness' ? 'objects' : 'selection'
      const args = config.args
      const arg =
        args && 'objects' in args
          ? args.objects
          : args && 'selection' in args
            ? args.selection
            : undefined
      if (!arg || arg.inputType !== 'selection' || !arg.validation)
        throw new Error('Missing selection validation')
      const validate = arg.validation
      const inputs = signal(
        partialFixture<ModelingDialogContext>({ results: world.kclManager })
      )
      const command: Command = {
        name: commandName,
        groupId: 'modeling',
        scopes: GLOBAL_COMMAND_SCOPES,
        needsReview: false,
        target: inputs,
        operation: deferOperation(vi.fn()),
        args: {
          [selectionKey]: {
            inputType: 'selection',
            required: true,
            multiple: true,
            selectionTypes: arg.selectionTypes,
            validation: ({ data, context, machineContext }) => {
              expect(machineContext).toBe(inputs.peek())
              return validate({ data, context, machineContext: inputs.peek() })
            },
          },
          next: { inputType: 'string', required: true },
        },
      }
      const actor = createCommandBar({
        commands: [command],
        wasmInstancePromise: Promise.resolve(world.instance),
      })
      actor.send({ type: 'Open' })
      actor.send({ type: 'Select command', data: { command } })
      const selectionArg = command.args?.[selectionKey]
      if (
        !selectionArg ||
        selectionArg.inputType !== 'selection' ||
        !selectionArg.validation
      )
        throw new Error('Missing built validation')
      return {
        actor,
        command,
        inputs,
        selectionKey,
        validation: selectionArg.validation,
      }
    }

    it.each([
      { name: 'viewport edge', selection: viewportEdge, accepted: true },
      { name: 'code segment', selection: codeSegment, accepted: false },
      {
        name: 'primitive viewport edge',
        selection: {
          graphSelections: [],
          otherSelections: [
            {
              type: 'enginePrimitive',
              entityId: 'edge',
              parentEntityId: 'body',
              primitiveType: 'edge',
              primitiveIndex: 19,
            },
          ],
        } satisfies Selections,
        accepted: true,
      },
    ])(
      'handles a wrapped $name submission',
      async ({ selection, accepted }) => {
        const { actor, selectionKey } = setup()
        try {
          actor.send({
            type: 'Submit argument',
            data: { [selectionKey]: selection },
          })
          await vi.waitFor(() => {
            expect(actor.phase.peek() === 'Gathering arguments').toBe(true)
            expect(actor.context.peek().currentArgument?.name).toBe(
              accepted ? 'next' : selectionKey
            )
          })
          expect(actor.context.peek().argumentsToSubmit[selectionKey]).toEqual(
            accepted ? selection : undefined
          )
        } finally {
          actor.dispose()
        }
      }
    )

    it('also accepts raw dialog values and ignores display-only edit selections', async () => {
      const { actor, inputs, validation, selectionKey } = setup()
      try {
        const context = actor.context.peek()

        const machineContext = inputs.peek()
        expect(
          await validation({ data: viewportEdge, context, machineContext })
        ).toBe(true)
        expect(
          await validation({ data: codeSegment, context, machineContext })
        ).toBe('Sketch segments cannot be used as solid-edge selections.')
        const editContext = {
          ...context,
          argumentsToSubmit: {
            nodeToEdit: [
              ['body', ''],
              [0, 'index'],
            ],
          },
        }
        expect(
          await validation({
            data: codeSegment,
            context: editContext,
            machineContext,
          })
        ).toBe(true)
        expect(
          await validation({
            data: { [selectionKey]: codeSegment },
            context: editContext,
            machineContext,
          })
        ).toBe(true)
      } finally {
        actor.dispose()
      }
    })
  }
)
