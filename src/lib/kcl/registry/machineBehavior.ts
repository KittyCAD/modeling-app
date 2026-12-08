import { observations as authInput } from '@src/registry/contracts/auth'
import { factory, provide } from 'plankton'
import { inputs, observe, observeService } from '@src/registry/inputs'
import { observations as commandsInput } from '@src/registry/contracts/commands'
import { observations as featuresInput } from '@src/registry/contracts/userFeatures'
import { observations as filesInput } from '@src/registry/contracts/fileOperations'
import { observations as projectInput } from '@src/lib/projectSession/next/contract'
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
const machinesInput = inputs({ manager: observeService(machineManagerService) })

/** Installing this provider enables legacy modeling behavior; the KCL view itself does not construct a machine. */
export const machineBehaviorExtension = factory({
  dependencies: {
    commandsInput,
    authInput,
    featuresInput,
    filesInput,
    projectInput,
    keymapInput,
    machinesInput,
    nativeSettings: kclExecutionSettingsFactory,
  },
  create: ({
    commandsInput,
    authInput,
    featuresInput,
    filesInput,
    projectInput,
    keymapInput,
    machinesInput,
    nativeSettings,
  }) => ({
    items: [
      provide(modelingBehaviorService, {
        create: async (context) => {
          const opening =
            projectInput.projectSessionService.current.value?.currentSession.peek()
          const metadata = createMachineProjectMetadata(opening)
          const { createMachineBehavior } = await import(
            '@src/lib/kcl/machine/behavior'
          )
          return createMachineBehavior(context, {
            commands: commandsInput.commandSystemService.required(),
            contextualCommands:
              commandsInput.contextualCommandsService.required(),
            kclExecutionSettings: nativeSettings,
            keymapTree: keymapInput.keymap.required().keymap,
            keymapScopes: keymapInput.scopes,
            fileOperations: filesInput.fileOperationsService.required(),
            getExportToken: () =>
              authInput.authService.current.peek()?.token.peek(),
            captureExportSources:
              projectInput.projectSourcesService.current.peek()?.capture,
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
            project: metadata.project,
            projectPath: metadata.projectPath,
          })
        },
      }),
    ],
  }),
})
