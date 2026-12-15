import { useSignals } from '@preact/signals-react/runtime'
import { useContext } from 'react'
import { selectCommand } from '@src/lib/commandUtils'
import { isDesktop } from '@src/lib/isDesktop'
import type { ModelExportAction } from '@src/lib/kcl/modeling/modelExportActions'
import { ModelingTools } from '@src/lib/projectSession/ModelingTools'
import { ProjectHeaderSessionContext } from '@src/lib/projectSession/next/headerContext'
import {
  PROJECT_ARCHIVE_COMMAND,
  PROJECT_IMPORT_COMMAND,
} from '@src/lib/projectSession/registry/menuCommands'
import { WorkspaceSelectionContext } from '@src/lib/workspaces/WorkspacePicker'

export function ModelingHeaderTools() {
  useSignals()
  const header = useContext(ProjectHeaderSessionContext)
  const selection = useContext(WorkspaceSelectionContext)
  if (!header || selection?.workspace?.id !== 'modeling') return null
  const {
    commands,
    modelExportTarget: target,
    session,
    machineApiEnabled,
  } = header
  const canMake = isDesktop() && machineApiEnabled
  function reason(action: ModelExportAction) {
    return target
      ? target.disabledReason(action)
      : 'Awaiting a connected Modeling Area'
  }
  function prepare(action: ModelExportAction) {
    if (session.signal.aborted || reason(action)) return
    const command = target?.prepare(action)
    if (!command) return
    commands.send({ type: 'Open' })
    commands.send({ type: 'Select command', data: { command } })
  }
  return (
    <ModelingTools
      addFile={() => selectCommand(commands, PROJECT_IMPORT_COMMAND)}
      importDisabled={
        session.project.value.metadata.readWriteAccess
          ? undefined
          : 'The project is read-only.'
      }
      archive={() => selectCommand(commands, PROJECT_ARCHIVE_COMMAND)}
      exportModel={() => prepare('Export')}
      exportDisabled={reason('Export')}
      make={canMake ? () => prepare('Make') : undefined}
      makeDisabled={canMake ? reason('Make') : undefined}
    />
  )
}
