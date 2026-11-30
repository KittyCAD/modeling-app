import { factory, provide } from 'plankton'
import { signal } from '@preact/signals-core'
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
    featuresInput,
    filesInput,
    projectInput,
    keymapInput,
    machinesInput,
    nativeSettings: kclExecutionSettingsFactory,
  },
  create: ({
    commandsInput,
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
            userFeatures: featuresInput.userFeaturesService.required(),
            machineManager:
              machinesInput.manager.current.value?.manager ??
              new MachineManager(),
            // TODO: Supply export metadata through a next-project adapter; execution already owns captured files.
            project: signal(undefined),
            projectPath: signal(
              projectInput.projectSessionService.current.value?.currentProject.peek()
                ?.contents.path ?? ''
            ),
          })
        },
      }),
    ],
  }),
})
