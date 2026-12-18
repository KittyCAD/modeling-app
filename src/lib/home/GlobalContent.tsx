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
      Open Design
    </Link>
  )
}

export function ComposerPlaceholder() {
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-auto p-4">
      <div className="m-auto w-full max-w-[34rem]">
        <Logo
          aria-hidden
          className="mx-auto mb-6 h-9 max-w-full text-primary"
        />
        <PreviewPrompt placeholder="What would you like to design?" />
      </div>
    </div>
  )
}

export function PreviewPrompt({ placeholder }: { placeholder: string }) {
  return (
    <>
      <input
        disabled
        aria-label="Zookeeper prompt"
        placeholder={placeholder}
        className="m-0 h-11 w-full cursor-not-allowed rounded-lg border-0 bg-2 px-3 text-sm placeholder:text-2"
      />
      <div className="mt-1 flex flex-wrap items-center justify-between gap-1 text-2">
        <span className="text-xs">Preview only</span>
        <div aria-hidden className="ml-auto flex items-center gap-3">
          <CustomIcon name="paperclip" className="h-5 w-5" />
          <svg
            width="20"
            height="20"
            viewBox="0 0 20 20"
            fill="none"
            stroke="currentColor"
            strokeLinecap="round"
          >
            <rect x="7.5" y="2.5" width="5" height="10" rx="2.5" />
            <path d="M5 10a5 5 0 0 0 10 0M10 15v2.5M7.5 17.5h5" />
          </svg>
          <CustomIcon
            name="arrowUp"
            className="h-8 w-8 rounded-md bg-3 p-1.5"
          />
        </div>
      </div>
    </>
  )
}
