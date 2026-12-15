import { useSignals } from '@preact/signals-react/runtime'
import { useReliesOnEngine } from '@src/hooks/useReliesOnEngine'
import { useApp, useSingletons } from '@src/lib/boot'
import { sendAddFileToProjectCommandForCurrentProject } from '@src/lib/commandBarConfigs/applicationCommandConfig'
import { selectCommand } from '@src/lib/commandUtils'
import { EXPORT_PROJECT_ARCHIVE_COMMAND } from '@src/lib/constants'
import { isDesktop } from '@src/lib/isDesktop'
import { isMobile } from '@src/lib/isMobile'
import {
  ModelingTool,
  ModelingTools,
} from '@src/lib/projectSession/ModelingTools'

export default function LegacyModelingTools() {
  useSignals()
  const { commands, settings, machineManager } = useApp()
  const { kclManager } = useSingletons()
  const unavailable = useReliesOnEngine(
    kclManager.isExecutingSignal.value ?? false
  )
  const canMake =
    isDesktop() && settings.current.value.app.machineApi.currentSignal.value
  return (
    <>
      {isMobile() && (
        <ModelingTool
          id="open-cmd"
          label="Open command bar"
          icon="command"
          onClick={() => commands.actor.send({ type: 'Open' })}
        />
      )}
      <ModelingTools
        addFile={() =>
          sendAddFileToProjectCommandForCurrentProject(
            settings.actor,
            commands.actor
          )
        }
        exportModel={() =>
          selectCommand(commands, { name: 'Export', groupId: 'modeling' })
        }
        exportDisabled={
          unavailable ? 'Need engine connection to export' : undefined
        }
        archive={() => selectCommand(commands, EXPORT_PROJECT_ARCHIVE_COMMAND)}
        make={
          canMake
            ? () =>
                selectCommand(commands, { name: 'Make', groupId: 'modeling' })
            : undefined
        }
        makeDisabled={canMake ? machineManager.noMachinesReason() : undefined}
      />
    </>
  )
}
