import type { Load, Screen } from '@src/lib/navigation/navigation'
import { PATHS } from '@src/lib/routePaths'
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
  project,
  local,
  global,
}: {
  inputs: WorkspaceShellInputs
  project: Load
  local: Load
  global?: {
    controller: ReturnType<typeof createGlobalWorkspace>
    loader: Load
    settings: ReactNode
    effects?: ReactNode
  }
}): Screen[] {
  function workspace(
    path: string,
    loader: Load,
    unbound?: typeof global
  ): Screen {
    return {
      path,
      loader,
      element: (
        <WorkspaceRoute inputs={inputs} global={unbound?.controller}>
          {unbound?.effects}
        </WorkspaceRoute>
      ),
      dialogs: {
        [PATHS.SETTINGS]: unbound ? (
          unbound.settings
        ) : (
          <ProjectSettings currentSession={inputs.session} />
        ),
        [PATHS.TELEMETRY]: <Telemetry />,
      },
    }
  }
  const screens = [
    workspace(PATHS.PROJECT + '/:id', project),
    workspace(PATHS.LOCAL + '/:path', local),
  ]
  if (global)
    screens.push(
      workspace(PATHS.HOME, global.loader, global),
      workspace(PATHS.LIBRARY + '/:libraryId', global.loader, global)
    )
  return screens
}
