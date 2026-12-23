import { useLaunchEffects } from '@src/lib/navigation/useLaunchEffects'
import { useSignals } from '@preact/signals-react/runtime'
import { CommandBar } from '@src/components/CommandBar/CommandBar'
import { useNavigation } from '@src/lib/navigation/NavigationView'
import type { ReactNode } from 'react'
import type { WorkspaceShellInputs } from '@src/lib/workspaces/registry/shellInputs'
import type { createGlobalWorkspace } from '@src/lib/workspaces/globalWorkspace'
import { WorkspaceShell } from '@src/lib/workspaces/WorkspaceShell'

/** Keep the same element tree across sibling routes, including their nested dialogs. */
export function WorkspaceRoute({
  inputs,
  global,
  children,
}: {
  inputs: WorkspaceShellInputs
  global?: ReturnType<typeof createGlobalWorkspace>
  children?: ReactNode
}) {
  useSignals()
  const { dialog } = useNavigation()
  useLaunchEffects()
  const destination = global ? { global } : { session: inputs.session.value }
  return (
    <>
      {dialog}
      <WorkspaceShell inputs={inputs} {...destination}>
        {children}
      </WorkspaceShell>
      <CommandBar />
    </>
  )
}
