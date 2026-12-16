import { useSignals } from '@preact/signals-react/runtime'
import { useContext } from 'react'
import { isDesktop } from '@src/lib/isDesktop'
import { ModelingTool } from '@src/lib/projectSession/ModelingTools'
import { ProjectHeaderSessionContext } from '@src/lib/projectSession/next/headerContext'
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
  if (!isDesktop() || !machineApiEnabled) return null
  const disabled = target
    ? target.disabledReason('Make')
    : 'Awaiting a connected Modeling Area'
  return (
    <ModelingTool
      id="make"
      label="Make part"
      icon="printer3d"
      disabled={disabled}
      onClick={() => {
        if (session.signal.aborted || !target || target.disabledReason('Make'))
          return
        const command = target.prepare('Make')
        if (!command) return
        commands.send({ type: 'Open' })
        commands.send({ type: 'Select command', data: { command } })
      }}
    />
  )
}
