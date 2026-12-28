import { workspaceController } from '@src/lib/workspaces/registry/tabScopes'
import { useLaunchEffects } from '@src/lib/navigation/useLaunchEffects'
import { useSignals } from '@preact/signals-react/runtime'
import { CommandBar } from '@src/components/CommandBar/CommandBar'
import { useNavigation } from '@src/lib/navigation/NavigationView'
import { computed } from '@preact/signals-core'
import { useMemo, type ReactNode } from 'react'
import type { WorkspaceShellInputs } from '@src/lib/workspaces/registry/shellInputs'
import { WorkspaceShell } from '@src/lib/workspaces/WorkspaceShell'

/** Keep the same element tree across sibling routes, including their nested dialogs. */
export function WorkspaceRoute({
  inputs,
  children,
}: {
  inputs: WorkspaceShellInputs
  children?: ReactNode
}) {
  useSignals()
  const { dialog, scope } = useNavigation()
  useLaunchEffects()
  const create = scope && workspaceController(inputs.scopes.value, scope)
  const controller = useMemo(
    () => computed(() => create?.(inputs)),
    [create, inputs]
  ).value
  if (!controller) return null
  return (
    <>
      {dialog}
      <WorkspaceShell inputs={inputs} controller={controller}>
        {children}
      </WorkspaceShell>
      <CommandBar />
    </>
  )
}
