import { globalScope } from '@src/lib/workspaces/registry/globalScope'
import { projectScope } from '@src/lib/projectSession/registry/projectScope'
import { dialogs } from '@src/lib/navigation/paths'
import type { Screen } from '@src/lib/navigation/navigation'
import { WorkspaceRoute } from '@src/lib/workspaces/WorkspaceRoute'
import type { WorkspaceShellInputs } from '@src/lib/workspaces/registry/shellInputs'
import { ProjectSettings } from '@src/lib/settings/ProjectSettings'
import { Telemetry } from '@src/routes/Telemetry'
import type { ReactNode } from 'react'
import type { createGlobalWorkspace } from '@src/lib/workspaces/globalWorkspace'

/** The same shell and error boundary must occupy the same level on every visit.
 * Dialogs render in its outlet without replacing the workspace. */
export function createWorkspaceRoutes({
  inputs,
  global,
}: {
  inputs: WorkspaceShellInputs
  global?: {
    controller: ReturnType<typeof createGlobalWorkspace>
    settings: ReactNode
    effects?: ReactNode
  }
}): Screen[] {
  function workspace(unbound?: typeof global): Screen {
    return {
      scope: unbound ? globalScope : projectScope,
      element: (
        <WorkspaceRoute inputs={inputs} global={unbound?.controller}>
          {unbound?.effects}
        </WorkspaceRoute>
      ),
      dialogs: {
        [dialogs.settings]: unbound ? (
          unbound.settings
        ) : (
          <ProjectSettings currentSession={inputs.session} />
        ),
        [dialogs.telemetry]: <Telemetry />,
      },
    }
  }
  return global ? [workspace(), workspace(global)] : [workspace()]
}
