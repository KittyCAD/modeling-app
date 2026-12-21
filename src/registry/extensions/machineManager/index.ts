import { networkMachineStatus } from '@src/components/NetworkMachineIndicator'
import { statusBarGlobalItemsFacet } from '@src/lib/statusBar/registry/contract'
import { isDesktop } from '@src/lib/isDesktop'
import { settingsService } from '@src/registry/contracts/settings'
import { observeService } from '@src/registry/inputs'
import { MachineManager } from '@src/lib/MachineManager'
import { machineManagerService } from '@src/registry/contracts/machineManager'
import {
  factory as defineFactory,
  provide,
  contribute,
  type Factory,
} from 'plankton'
export const machineManagerExtension = defineFactory({
  key: 'machine-manager-extension',
  dependencies: { settings: observeService(settingsService) },
  create: ({ settings }) => {
    const machineManager =
      typeof window !== 'undefined' && window.electron
        ? new MachineManager({
            getMachineApiIp: window.electron.getMachineApiIp,
            listMachines: window.electron.listMachines,
          })
        : new MachineManager()

    const service = { manager: machineManager }
    return {
      exports: service,
      items: [
        provide(machineManagerService, service),
        contribute(statusBarGlobalItemsFacet, () =>
          isDesktop() &&
          settings.current.value?.current.value.app.machineApi.currentSignal
            .value
            ? networkMachineStatus(machineManager)
            : null
        ),
      ],
    }
  },
}) satisfies Factory
export default [machineManagerExtension]
