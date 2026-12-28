import { urlPersistenceFacet } from '@src/lib/navigation/registry/persistence'
import { settingsPersistence } from '@src/lib/settings/navigation'
import { projectSettingsService } from '@src/lib/settings/registry/contract'
import { prepareProjectSettings } from '@src/lib/settings/project'
import { SettingsStore } from '@src/lib/settings/store'
import { effect, untracked } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import { commandsFacet } from '@src/registry/contracts/commands'
import { settingsCommands } from '@src/lib/settings/registry/commands'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import { fileOperationsExtension } from '@src/registry/extensions/fileOperations'
import { observations as projectLibrariesObservations } from '@src/registry/contracts/projectLibraries'
import {
  observations as settingsObservations,
  type SettingsRegistryService,
  settingsService,
} from '@src/lib/settings/registry/contract'
import {
  factory as defineFactory,
  provide,
  contribute,
  type Factory,
} from 'plankton'
export const createSettingsExtension = ({
  files = fileOperationsExtension,
}: {
  files?: Factory<{ operations: FileOperationsRegistryService }>
} = {}) =>
  defineFactory({
    dependencies: {
      settings: settingsObservations,
      projectLibraries: projectLibrariesObservations,
      files,
    },
    key: 'settings-extension',
    create: ({
      settings: settingsInputs,
      projectLibraries: projectLibrariesInputs,
      files,
    }) => {
      const store = new SettingsStore(undefined, {
        files: files.operations,
        options: () => ({
          extensionSettings: settingsInputs.settingsFacet.peek(),
          defaultProjectLibraries:
            projectLibrariesInputs.projectLibrarySettingDefaultsFacet.peek(),
          projectLibrarySettingDefaultPolicies:
            projectLibrariesInputs.projectLibrarySettingDefaultPoliciesFacet.peek(),
        }),
      })
      const serviceImpl: SettingsRegistryService = {
        store,
        current: store.current,
        get: () => store.current.value,
        edit: store.edit,
        useSettings: () => {
          useSignals()
          return store.current.value
        },
      }
      return {
        exports: serviceImpl,
        start() {
          return effect(() => {
            const catalog = settingsInputs.settingsFacet.value
            untracked(() => store.configure(catalog))
          })
        },
        items: [
          contribute(commandsFacet, () => {
            const target = store.project.value
            return settingsCommands(
              serviceImpl.current.value,
              settingsInputs.settingsFacet.value,
              !!target?.readWriteAccess,
              (path, level, value) => {
                if (
                  level === 'project' &&
                  (!target?.readWriteAccess ||
                    target.signal?.aborted ||
                    store.project.peek() !== target)
                )
                  return
                store.edit(path, level, value)
              }
            )
          }),
          contribute(urlPersistenceFacet, () => settingsPersistence),
          provide(settingsService, serviceImpl),
          provide(projectSettingsService, {
            prepare: (target, signal) =>
              prepareProjectSettings(
                store,
                target,
                () => store.read({ ...target, signal }),
                signal
              ),
          }),
        ],
        dispose: () => {
          store.dispose()
        },
      }
    },
  }) satisfies Factory
export const settingsExtension = createSettingsExtension()
export default [settingsExtension]
