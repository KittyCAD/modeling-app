import { routerService } from '@src/lib/navigation/registry/contract'
import { urlPersistenceFacet } from '@src/lib/navigation/registry/persistence'
import { openSettings, settingsPersistence } from '@src/lib/settings/navigation'
import { projectSettingsService } from '@src/lib/settings/registry/contract'
import { prepareProjectSettings } from '@src/lib/settings/project'
import { readAndValidateSettings } from '@src/lib/settings/settingsUtils'
import { signal } from '@preact/signals-core'
import type { SettingsType } from '@src/lib/settings/initialSettings'
import { createSettings } from '@src/lib/settings/initialSettings'
import {
  getOnlySettingsFromContext,
  type SettingsActorType,
  settingsMachine,
} from '@src/machines/settingsMachine'
import {
  type CommandSystemService,
  GLOBAL_COMMAND_SCOPES,
  provideCommand,
} from '@src/registry/contracts/commands'
import { commandsExtension } from '@src/registry/extensions/commands'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import { fileOperationsExtension } from '@src/registry/extensions/fileOperations'
import { observations as projectLibrariesObservations } from '@src/registry/contracts/projectLibraries'
import {
  observations as settingsObservations,
  type SettingsRegistryService,
  settingsService,
} from '@src/registry/contracts/settings'
import { observations as wasmObservations } from '@src/registry/contracts/wasm'
import { observeService } from '@src/registry/inputs'
import { useSelector } from '@xstate/react'
import {
  factory as defineFactory,
  provide,
  contribute,
  type Factory,
} from 'plankton'
import { createActor } from 'xstate'

const tabCommands = [
  {
    tab: 'keybindings',
    displayName: 'Keybinds',
    description: 'View and edit keyboard shortcuts',
    icon: 'keyboard',
  },
  {
    tab: 'plugins',
    displayName: 'Plugins',
    description: 'Choose which plugins to enable',
    icon: 'function',
  },
] as const

export const createSettingsExtension = ({
  commands = commandsExtension,
  files = fileOperationsExtension,
}: {
  commands?: Factory<CommandSystemService>
  files?: Factory<{ operations: FileOperationsRegistryService }>
} = {}) =>
  defineFactory({
    dependencies: {
      wasm: wasmObservations,
      commands,
      router: observeService(routerService),
      settings: settingsObservations,
      projectLibraries: projectLibrariesObservations,
      files,
    },
    key: 'settings-extension',
    create: ({
      wasm: wasmInputs,
      commands,
      router,
      settings: settingsInputs,
      projectLibraries: projectLibrariesInputs,
      files,
    }) => {
      const settingsSignal = signal<SettingsType>(createSettings())
      let settingsActor: SettingsActorType | undefined
      let settingsSubscription:
        | {
            unsubscribe: () => void
          }
        | undefined
      const getWasmPromise = () =>
        wasmInputs.wasmPromiseFacet.value ??
        Promise.reject(new Error('Missing WASM promise registry value.'))
      const ensureActor = () => {
        if (settingsActor) {
          return settingsActor
        }
        const extensionSettings = settingsInputs.settingsFacet.value
        const defaultProjectLibraries =
          projectLibrariesInputs.projectLibrarySettingDefaultsFacet.value
        const projectLibrarySettingDefaultPolicies =
          projectLibrariesInputs.projectLibrarySettingDefaultPoliciesFacet.value
        const actor = createActor(settingsMachine, {
          input: {
            ...createSettings(extensionSettings),
            commandBarActor: commands.actor,
            defaultProjectLibraries,
            projectLibrarySettingDefaultPolicies,
            extensionSettings,
            fileOperations: files.operations,
            wasmInstancePromise: getWasmPromise(),
          },
        }).start()
        settingsSignal.value = getOnlySettingsFromContext(
          actor.getSnapshot().context
        )
        settingsSubscription = actor.subscribe((snapshot) => {
          settingsSignal.value = getOnlySettingsFromContext(snapshot.context)
        })
        settingsActor = actor
        return settingsActor
      }
      const serviceImpl: SettingsRegistryService = {
        get actor() {
          return ensureActor()
        },
        get current() {
          ensureActor()
          return settingsSignal
        },
        get: () => {
          ensureActor()
          return settingsSignal.value
        },
        send: (...args: Parameters<SettingsActorType['send']>) =>
          ensureActor().send(...args),
        useSettings: () =>
          useSelector(ensureActor(), (state) => {
            return getOnlySettingsFromContext(state.context)
          }),
      }
      return {
        exports: serviceImpl,
        items: [
          contribute(urlPersistenceFacet, () => settingsPersistence),
          ...tabCommands.map(({ tab, ...command }) =>
            provideCommand({
              ...command,
              name: tab,
              groupId: 'routes',
              scopes: GLOBAL_COMMAND_SCOPES,
              needsReview: false,
              onSubmit: () => openSettings(router.required(), { tab }),
            })
          ),
          provide(settingsService, serviceImpl),
          provide(projectSettingsService, {
            prepare: (target, signal) =>
              prepareProjectSettings(
                ensureActor(),
                target,
                async () =>
                  (
                    await readAndValidateSettings(
                      files.operations,
                      getWasmPromise(),
                      {
                        defaultProjectLibraries:
                          projectLibrariesInputs
                            .projectLibrarySettingDefaultsFacet.value,
                        projectLibrarySettingDefaultPolicies:
                          projectLibrariesInputs
                            .projectLibrarySettingDefaultPoliciesFacet.value,
                        extensionSettings: settingsInputs.settingsFacet.value,
                        projectPath: target.path,
                        projectReadOnly: !target.readWriteAccess,
                        projectSignal: signal,
                      }
                    )
                  ).settings,
                signal
              ),
          }),
        ],
        dispose: () => {
          settingsSubscription?.unsubscribe()
          settingsActor?.stop()
        },
      }
    },
  }) satisfies Factory
export const settingsExtension = createSettingsExtension()
export default [settingsExtension]
