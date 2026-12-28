import { effect, signal, untracked } from '@preact/signals-core'
import {
  type CommandBarEvent,
  createCommandBar,
} from '@src/lib/commands/commandBar'
import { createContextualCommands } from '@src/lib/commands/contextual'
import type { Command } from '@src/lib/commandTypes'
import type { MachineManager } from '@src/lib/MachineManager'
import { projectSessionService as nextProjectSessionService } from '@src/lib/projectSession/next/contract'
import { projectHistoryObservation } from '@src/lib/projectSession/next/history'
import {
  COMMAND_PALETTE_OPEN_COMMAND_SCOPE,
  type CommandScopeService,
  type CommandSystemService,
  commandKey,
  commandSystemService,
  commandsFacet,
  observations as commandsObservations,
  contextualCommandsService,
} from '@src/registry/contracts/commands'
import { observations as userFeaturesObservations } from '@src/registry/contracts/userFeatures'
import { observations as wasmObservations } from '@src/registry/contracts/wasm'
import { machineManagerExtension } from '@src/registry/extensions/machineManager'
import { inputs, observeService } from '@src/registry/inputs'
import {
  contribute,
  factory as defineFactory,
  type Factory,
  provide,
} from 'plankton'
import { createAppCommands } from './appCommands'
import { createToolbarCommands } from './toolbarCommands'

type FindAndSelectCommandEvent = Extract<
  CommandBarEvent,
  {
    type: 'Find and select command'
  }
>
export const createCommandsExtension = (
  machines: Factory<{ manager: MachineManager }> = machineManagerExtension
) =>
  defineFactory({
    dependencies: {
      commands: commandsObservations,
      machines,
      wasm: wasmObservations,
    },
    key: 'commands-extension',
    create: ({ commands: commandsInputs, machines, wasm: wasmInputs }) => {
      const commandsSignal = commandsInputs.commandsFacet
      const paletteOpen = signal(false)
      const contextual = createContextualCommands(paletteOpen)
      let ownedScopes: readonly string[] = []
      let contextualScopeOwner: CommandScopeService | undefined
      let bar: ReturnType<typeof createCommandBar> | undefined
      let commandPaletteScopeOwner: CommandScopeService | undefined
      let stopCommandPaletteScopeSync: (() => void) | undefined
      let stopCommandsEffect: (() => void) | undefined
      let registeredCommands: readonly Command[] = []
      let pendingCommandSelections: FindAndSelectCommandEvent[] = []

      const commandIsRegistered = (event: FindAndSelectCommandEvent) =>
        bar?.commands
          .peek()
          .some(
            (command) =>
              command.name === event.data.name &&
              command.groupId === event.data.groupId
          ) ?? false

      const flushPendingCommandSelections = () => {
        if (!bar || pendingCommandSelections.length === 0) {
          return
        }
        const readySelections =
          pendingCommandSelections.filter(commandIsRegistered)
        pendingCommandSelections = pendingCommandSelections.filter(
          (event) => !commandIsRegistered(event)
        )

        for (const event of readySelections) {
          bar.send(event)
        }
      }

      const ensureBar = () => {
        if (bar) {
          return bar
        }
        const machineManager = machines.manager
        const wasmPromise =
          wasmInputs.wasmPromiseFacet.value ??
          Promise.reject(new Error('Missing WASM promise registry value.'))

        bar = createCommandBar({
          commands: [],
          wasmInstancePromise: wasmPromise,
          machineManager,
        })

        const syncCommandPaletteScope = () => {
          const open = !!bar && bar.phase.value !== 'Closed'
          const commandScopes = commandsInputs.commandScopeService.current.value
          if (
            commandPaletteScopeOwner === commandScopes &&
            paletteOpen.peek() === open
          )
            return
          paletteOpen.value = open
          if (!commandScopes || !bar) {
            return
          }
          untracked(() => {
            if (commandPaletteScopeOwner !== commandScopes) {
              commandPaletteScopeOwner?.removeScope(
                COMMAND_PALETTE_OPEN_COMMAND_SCOPE
              )
              commandPaletteScopeOwner = commandScopes
            }

            if (!paletteOpen.peek()) {
              commandScopes.removeScope(COMMAND_PALETTE_OPEN_COMMAND_SCOPE)
            } else {
              commandScopes.applyScope(COMMAND_PALETTE_OPEN_COMMAND_SCOPE)
            }
          })
        }

        stopCommandPaletteScopeSync = effect(syncCommandPaletteScope)
        stopCommandsEffect = effect(() => {
          const source = contextual.commandSource.value
          const nextCommands = [
            ...new Map(
              [...commandsSignal.value, ...(source?.commands.value ?? [])].map(
                (command) => [commandKey(command), command]
              )
            ).values(),
          ]
          const nextScopes = source?.scopes.value ?? []
          const scopes = commandsInputs.commandScopeService.current.value
          untracked(() => {
            if (contextualScopeOwner !== scopes) {
              for (const scope of ownedScopes)
                contextualScopeOwner?.removeScope(scope)
              contextualScopeOwner = scopes
              ownedScopes = []
            }
            for (const scope of ownedScopes)
              if (!nextScopes.includes(scope)) scopes?.removeScope(scope)
            for (const scope of nextScopes)
              if (!ownedScopes.includes(scope)) scopes?.applyScope(scope)
            ownedScopes = nextScopes
            if (registeredCommands.length > 0)
              bar?.send({
                type: 'Remove commands',
                data: { commands: [...registeredCommands] },
              })
            if (nextCommands.length > 0)
              bar?.send({
                type: 'Add commands',
                data: { commands: [...nextCommands] },
              })
            registeredCommands = nextCommands
            flushPendingCommandSelections()
          })
        })

        return bar
      }

      const serviceImpl: CommandSystemService = {
        get context() {
          return ensureBar().context
        },
        get phase() {
          return ensureBar().phase
        },
        get dialog() {
          return ensureBar().dialog
        },
        get selectedCommand() {
          return ensureBar().selectedCommand
        },
        get commands() {
          return ensureBar().commands
        },
        send: (event) => {
          ensureBar()

          if (
            event.type === 'Find and select command' &&
            !commandIsRegistered(event)
          ) {
            pendingCommandSelections = [
              ...pendingCommandSelections.filter(
                (pending) =>
                  pending.data.name !== event.data.name ||
                  pending.data.groupId !== event.data.groupId
              ),
              event,
            ]
            return
          }

          bar?.send(event)
        },
      }

      return {
        exports: serviceImpl,
        items: [
          provide(commandSystemService, serviceImpl),
          provide(contextualCommandsService, contextual),
        ],
        dispose: () => {
          contextual.dispose()
          for (const scope of ownedScopes)
            contextualScopeOwner?.removeScope(scope)
          pendingCommandSelections = []
          stopCommandPaletteScopeSync?.()
          // Disposal publishes an empty graph before cleanup, so retain the service
          // used by this actor rather than looking it up after its provider is gone.
          commandPaletteScopeOwner?.removeScope(
            COMMAND_PALETTE_OPEN_COMMAND_SCOPE
          )
          stopCommandsEffect?.()
          bar?.dispose()
        },
      }
    },
  }) satisfies Factory
export const commandsExtension = createCommandsExtension()
export const toolbarCommandsItem = defineFactory({
  dependencies: {
    userFeatures: userFeaturesObservations,
    next: inputs({
      projectHistoryObservation,
      project: observeService(nextProjectSessionService),
    }),
  },
  key: 'toolbar-commands',
  create: ({ userFeatures: userFeaturesInputs, next }) => {
    return {
      items: [
        ...[
          // The global catalog supplies keymap metadata. Only the focused view
          // supplies executable Modeling commands, bound to its own lifetime.
          ...createToolbarCommands(
            () => undefined,
            () => userFeaturesInputs.userFeaturesService.current.value
          ),
          ...createAppCommands(
            () => undefined,
            () => {
              const opening = next.project.current.peek()?.currentSession.peek()
              return (
                opening &&
                next.projectHistoryObservation.current
                  .peek()
                  ?.forSession(opening)
              )
            }
          ),
        ].map((command) =>
          contribute(commandsFacet, () => command, {
            key: commandKey(command),
          })
        ),
      ],
    }
  },
}) satisfies Factory
const commandsRegistryItem = [commandsExtension, toolbarCommandsItem]
export default commandsRegistryItem
