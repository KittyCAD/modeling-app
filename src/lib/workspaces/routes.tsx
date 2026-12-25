import type { ScopeToken } from '@src/lib/workspaces/registry/tabScopes'
import { globalScope } from '@src/lib/workspaces/registry/globalScope'
import { projectScope } from '@src/lib/projectSession/registry/projectScope'
import { dialogs } from '@src/lib/navigation/paths'
import type { Screen } from '@src/lib/navigation/navigation'
import { WorkspaceRoute } from '@src/lib/workspaces/WorkspaceRoute'
import type { WorkspaceShellInputs } from '@src/lib/workspaces/registry/shellInputs'
import { ProjectSettings } from '@src/lib/settings/ProjectSettings'
import { Telemetry } from '@src/routes/Telemetry'
import type { ReactNode } from 'react'

/** The same shell and error boundary must occupy the same level on every visit.
 * Dialogs render in its outlet without replacing the workspace. */
export function createWorkspaceRoutes({
  inputs,
  global,
}: {
  inputs: WorkspaceShellInputs
  global?: {
    settings: ReactNode
    effects?: ReactNode
  }
}): Screen[] {
  function workspace(
    scope: ScopeToken,
    settings: ReactNode,
    effects?: ReactNode
  ): Screen {
    return {
      scope,
      element: <WorkspaceRoute inputs={inputs}>{effects}</WorkspaceRoute>,
      dialogs: {
        [dialogs.settings]: settings,
        [dialogs.telemetry]: <Telemetry />,
      },
    }
  }
  const project = workspace(
    projectScope,
    <ProjectSettings currentSession={inputs.session} />
  )
  return global
    ? [project, workspace(globalScope, global.settings, global.effects)]
    : [project]
}
