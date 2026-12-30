import { observations as storageInput } from '@src/lib/projectSession/storage'
import { observations as savingInput } from '@src/lib/save/registry/contract'
import { refreshSketchSource } from '@src/lib/kcl/machine/refreshSketchSource'
import { observations as authInput } from '@src/lib/auth/registry/contract'
import { notificationsService } from '@src/lib/notifications/registry/contract'
import { factory, provide } from 'plankton'
import { inputs, observe, observeService } from '@src/registry/inputs'
import { observations as commandsInput } from '@src/registry/contracts/commands'
import { observations as featuresInput } from '@src/registry/contracts/userFeatures'
import { observations as filesInput } from '@src/registry/contracts/fileOperations'
import { observations as editorInput } from '@src/lib/editors/registry/contract'
import {
  keymapService,
  keymapScopesFacet,
} from '@src/registry/contracts/keymap'
import { machineManagerService } from '@src/registry/contracts/machineManager'
import { MachineManager } from '@src/lib/MachineManager'
import { kclExecutionSettingsFactory } from '@src/lib/kcl/scene/executionSettingsRegistry'
import { createMachineProjectMetadata } from '@src/lib/kcl/machine/projectMetadata'
import { modelingBehaviorService } from '@src/lib/kcl/registry/contract'

const keymapInput = inputs({
  keymap: observeService(keymapService),
  scopes: observe(keymapScopesFacet),
})
const machinesInput = inputs({
  manager: observeService(machineManagerService),
})

/** Installing this provider enables legacy modeling behavior; the KCL view itself does not construct a machine. */
export const machineBehaviorExtension = factory({
  dependencies: {
    notifications: observeService(notificationsService),
    commandsInput,
    authInput,
    featuresInput,
    filesInput,
    storageInput,
    savingInput,
    editorInput,
    keymapInput,
    machinesInput,
    nativeSettings: kclExecutionSettingsFactory,
  },
  create: ({
    notifications,
    commandsInput,
    authInput,
    featuresInput,
    filesInput,
    storageInput,
    savingInput,
    editorInput,
    keymapInput,
    machinesInput,
    nativeSettings,
  }) => ({
    items: [
      provide(modelingBehaviorService, {
        create: async (context) => {
          // Navigation prepares the editor before its project becomes selected.
          const opening = editorInput.editorsService.current
            .peek()
            ?.openingFor(context.editor)
          const metadata = createMachineProjectMetadata(opening)
          const { createMachineBehavior } = await import(
            '@src/lib/kcl/machine/behavior'
          )
          return createMachineBehavior(context, {
            commands: commandsInput.commandSystemService.required(),
            projectLifetime: opening?.signal,
            refreshSketchSource: async () => {
              const saving = savingInput.editorSaveService.current.peek()
              if (!opening || !saving) return
              const root = opening.project.peek().contents.path
              const storage = storageInput.projectStorageProvidersFacet
                .peek()
                .map((resolve) => resolve(root))
                .find(Boolean)
              await refreshSketchSource(
                context.editor,
                opening.signal,
                saving,
                storage,
                (path) =>
                  filesInput.fileOperationsService.required().readFile(path)
              )
            },
            contextualCommands:
              commandsInput.contextualCommandsService.required(),
            kclExecutionSettings: nativeSettings,
            keymapTree: keymapInput.keymap.required().keymap,
            keymapScopes: keymapInput.scopes,
            fileOperations: filesInput.fileOperationsService.required(),
            notifications: () => notifications.current.peek(),
            userFeatures: featuresInput.userFeaturesService.required(),
            canExportSolidWorks: () => {
              const auth = authInput.authService.current.value
              const features = featuresInput.userFeaturesService.current.value
              return (
                !!auth?.isLoggedIn.value &&
                features?.context.value.token === auth.token.value &&
                features.has('solidworks_export', false)
              )
            },
            machineManager:
              machinesInput.manager.current.value?.manager ??
              new MachineManager(),
            projectContents: () => opening?.project.peek().contents,
            project: metadata.project,
            projectPath: metadata.projectPath,
          })
        },
      }),
    ],
  }),
})
