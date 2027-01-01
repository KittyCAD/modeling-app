import { signal } from '@preact/signals-core'
import { urlPersistenceFacet } from '@src/lib/navigation/registry/persistence'
import type { SettingsType } from '@src/lib/settings/initialSettings'
import { createSettings } from '@src/lib/settings/initialSettings'
import { settingsPersistence } from '@src/lib/settings/navigation'
import { prepareProjectSettings } from '@src/lib/settings/project'
import { projectSettingsService } from '@src/lib/settings/registry/contract'
import { readAndValidateSettings } from '@src/lib/settings/settingsUtils'
import {
  getOnlySettingsFromContext,
  type SettingsActorType,
  settingsMachine,
} from '@src/machines/settingsMachine'
import type { CommandSystemService } from '@src/registry/contracts/commands'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import { observations as projectLibrariesObservations } from '@src/registry/contracts/projectLibraries'
import {
  type SettingsRegistryService,
  observations as settingsObservations,
  settingsService,
} from '@src/registry/contracts/settings'
import { observations as wasmObservations } from '@src/registry/contracts/wasm'
import { commandsExtension } from '@src/registry/extensions/commands'
import { fileOperationsExtension } from '@src/registry/extensions/fileOperations'
import { useSelector } from '@xstate/react'
import {
  contribute,
  factory as defineFactory,
  type Factory,
  provide,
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
      let initializing = false
      const createSettingsActor = () => {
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
        })
        // Startup registers commands that can synchronously read the workspace
        // settings. They must see this actor or a second theme watcher survives.
        settingsActor = actor
        settingsSignal.value = getOnlySettingsFromContext(
          actor.getSnapshot().context
        )
        settingsSubscription = actor.subscribe((snapshot) => {
          settingsSignal.value = getOnlySettingsFromContext(snapshot.context)
        })
        actor.start()
        return actor
      }
      const ensureActor = () => {
        if (settingsActor) {
          return settingsActor
        }
        initializing = true
        try {
          return createSettingsActor()
        } finally {
          initializing = false
        }
      }
      const serviceImpl: SettingsRegistryService = {
        get actor() {
          return ensureActor()
        },
        get current() {
          // Workspace definitions can observe current while supplying startup
          // inputs. The same signal receives the loaded settings below.
          if (!initializing) {
            ensureActor()
          }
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
