import { useSignals } from '@preact/signals-react/runtime'
import { useApp } from '@src/lib/boot'
import { getHomeProjectOpenState } from '@src/lib/homeProjectActions'
import { homeProjectActionsService } from '@src/registry/contracts/homeProjects'
import { visibleHomeProjects } from '@src/lib/homeProjects/visibility'
import { WorkspaceTabLink } from '@src/lib/workspaces/WorkspaceTabLink'
import {
  recentProjectHref,
  newWorkspaceTabHistory,
} from '@src/lib/workspaces/tabs'
import { libraryView } from '@src/lib/workspaces/presets'
import { PATHS } from '@src/lib/routePaths'

/** Opening a library item from inside a project keeps the working project in its Tab. */
export function LibraryLinks() {
  useSignals()
  const { registry } = useApp()
  const entries = visibleHomeProjects(registry).projects
  const actions = registry.required(homeProjectActionsService)
  return (
    <div className="flex h-full flex-col gap-2 overflow-auto p-3 text-sm">
      <WorkspaceTabLink
        to={`${PATHS.HOME}?workspace=${libraryView.id}`}
        state={newWorkspaceTabHistory}
      >
        Browse all libraries
      </WorkspaceTabLink>
      {entries.map((entry) => {
        const href = recentProjectHref(entry)
        const { openDisabledReason, readOnlyProjectDescription } =
          getHomeProjectOpenState(entry, actions, !!href)
        if (openDisabledReason)
          return (
            <span
              key={entry.id}
              title={openDisabledReason}
              aria-disabled="true"
              role="link"
            >
              {entry.title || entry.name}
            </span>
          )
        return (
          href && (
            <WorkspaceTabLink
              key={entry.id}
              className="truncate rounded px-2 py-1 hover:bg-3"
              aria-description={readOnlyProjectDescription}
              to={href}
              state={newWorkspaceTabHistory}
            >
              {entry.title || entry.name}
            </WorkspaceTabLink>
          )
        )
      })}
    </div>
  )
}
export function WelcomeLink() {
  return (
    <WorkspaceTabLink
      to={PATHS.HOME}
      state={newWorkspaceTabHistory}
      className="grid h-full place-items-center p-2 text-sm"
    >
      Open Home
    </WorkspaceTabLink>
  )
}
