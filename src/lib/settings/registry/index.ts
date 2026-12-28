import { urlPersistenceFacet } from '@src/lib/navigation/registry/persistence'
import { settingsPersistence } from '@src/lib/settings/navigation'
import { projectSettingsService } from '@src/lib/settings/registry/contract'
import { prepareProjectSettings } from '@src/lib/settings/project'
import { readAndValidateSettings } from '@src/lib/settings/settingsUtils'
import {
  coreDefinitions,
  createSettings,
} from '@src/lib/settings/initialSettings'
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
  settingsFacet,
  type SettingsRegistryService,
  settingsService,
} from '@src/lib/settings/registry/contract'
import { useSelector } from '@xstate/react'
import {
  factory as defineFactory,
  provide,
  contribute,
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
      commands,
      settings: settingsObservations,
      projectLibraries: projectLibrariesObservations,
      files,
    },
    key: 'settings-extension',
    create: ({
      commands,
      settings: settingsInputs,
      projectLibraries: projectLibrariesInputs,
      files,
    }) => {
      let settingsActor: SettingsActorType | undefined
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
            commandDispatch: commands,
            defaultProjectLibraries,
            projectLibrarySettingDefaultPolicies,
            extensionSettings,
            fileOperations: files.operations,
          },
        }).start()
        settingsActor = actor
        return settingsActor
      }
      const serviceImpl: SettingsRegistryService = {
        get actor() {
          return ensureActor()
        },
        get current() {
          return ensureActor().getSnapshot().context.values.current
        },
        get: () => ensureActor().getSnapshot().context.values.current.value,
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
          contribute(settingsFacet, coreDefinitions),
          contribute(urlPersistenceFacet, () => settingsPersistence),
          provide(settingsService, serviceImpl),
          provide(projectSettingsService, {
            prepare: (target, signal) =>
              prepareProjectSettings(
                ensureActor(),
                target,
                async () =>
                  (
                    await readAndValidateSettings(files.operations, {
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
                    })
                  ).settings,
                signal
              ),
          }),
        ],
        dispose: () => {
          settingsActor?.stop()
        },
      }
    },
  }) satisfies Factory
export const settingsExtension = createSettingsExtension()
export default [settingsExtension]
