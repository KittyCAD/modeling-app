import { signal } from '@preact/signals-core'
import { SettingsHeaderLink } from '@src/lib/settings/SettingsHeaderLink'
import { appHeaderGlobalItemsFacet } from '@src/registry/contracts/appHeader'
import type { SettingsType } from '@src/lib/settings/initialSettings'
import { createSettings } from '@src/lib/settings/initialSettings'
import {
  getOnlySettingsFromContext,
  type SettingsActorType,
  settingsMachine,
} from '@src/machines/settingsMachine'
import type { CommandSystemService } from '@src/registry/contracts/commands'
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
import { useSelector } from '@xstate/react'
import {
  factory as defineFactory,
  contribute,
  type InputOf,
  provide,
  type Factory,
} from 'plankton'
import { createActor } from 'xstate'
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
      settings: settingsObservations,
      projectLibraries: projectLibrariesObservations,
      files,
    },
    key: 'settings-extension',
    create: ({
      wasm: wasmInputs,
      commands,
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
        items: [provide(settingsService, serviceImpl)],
        dispose: () => {
          settingsSubscription?.unsubscribe()
          settingsActor?.stop()
        },
      }
    },
  }) satisfies Factory
export const settingsExtension = createSettingsExtension()
const settingsRegistryItem = [
  contribute(
    appHeaderGlobalItemsFacet,
    (): InputOf<typeof appHeaderGlobalItemsFacet> =>
      ({
        id: 'settings',
        Component: SettingsHeaderLink,
        order: 1,
      }) satisfies InputOf<typeof appHeaderGlobalItemsFacet>
  ),
  settingsExtension,
]
export default settingsRegistryItem
