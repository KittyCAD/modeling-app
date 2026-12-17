import { useMemo } from 'react'
import { useSignals } from '@preact/signals-react/runtime'
import type {
  ModelExportAction,
  ModelExportTarget,
} from '@src/lib/kcl/modeling/modelExportActions'
import { ActionType, type ActionLibrary } from '@src/lib/layout/types'
import type { SettingsRegistryService } from '@src/registry/contracts/settings'
import type { CommandSystemService } from '@src/registry/contracts/commands'
import { selectCommand } from '@src/lib/commandUtils'
import {
  PROJECT_ARCHIVE_COMMAND,
  PROJECT_IMPORT_COMMAND,
} from '@src/lib/projectSession/registry/menuCommands'
import { isDesktop } from '@src/lib/isDesktop'

export function useProjectLayoutActions(
  commands: CommandSystemService,
  settings: SettingsRegistryService,
  modelExportTarget: ModelExportTarget | undefined
): ActionLibrary {
  return useMemo(() => {
    const modelAction = (name: ModelExportAction) => {
      return {
        execute: () => {
          const command = modelExportTarget?.prepare(name)
          if (!command) return
          commands.send({ type: 'Open' })
          commands.send({ type: 'Select command', data: { command } })
        },
        useDisabled: function useModelActionDisabled() {
          useSignals()
          return modelExportTarget
            ? modelExportTarget.disabledReason(name)
            : 'Awaiting a connected Modeling view'
        },
      }
    }
    return {
      [ActionType.AddFile]: {
        execute: () => selectCommand(commands.actor, PROJECT_IMPORT_COMMAND),
      },
      [ActionType.ExportProjectArchive]: {
        execute: () => selectCommand(commands.actor, PROJECT_ARCHIVE_COMMAND),
      },
      [ActionType.Export]: modelAction('Export'),
      [ActionType.Make]: {
        ...modelAction('Make'),
        useHidden: () =>
          !isDesktop() ||
          !settings.current.value.app.machineApi.currentSignal.value,
      },
      [ActionType.CommandBar]: {
        execute: () => commands.send({ type: 'Open' }),
      },
    }
  }, [commands, modelExportTarget, settings])
}
