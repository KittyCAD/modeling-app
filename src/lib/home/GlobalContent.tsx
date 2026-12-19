import { useSignals } from '@preact/signals-react/runtime'
import { useApp } from '@src/lib/boot'
import { homeProjectEntriesFacet } from '@src/registry/contracts/homeProjects'
import { Link } from 'react-router-dom'
import { recentProjectHref } from '@src/lib/homeProjects/openTarget'
import { newWorkspaceTabHistory } from '@src/lib/workspaces/tabs'
import { PATHS } from '@src/lib/routePaths'

/** Opening a library item from inside a project keeps the working project in its Tab. */
export function LibraryLinks() {
  useSignals()
  const { registry } = useApp()
  const entries = registry.observe(homeProjectEntriesFacet).value
  return (
    <div className="flex h-full flex-col gap-2 overflow-auto p-3 text-sm">
      <Link to={PATHS.HOME + '?workspace=home'} state={newWorkspaceTabHistory}>
        Browse all libraries
      </Link>
      {entries.map((entry) => {
        const href = recentProjectHref(entry)
        return (
          href && (
            <Link
              key={entry.id}
              className="truncate rounded px-2 py-1 hover:bg-3"
              to={href}
              state={newWorkspaceTabHistory}
            >
              {entry.title || entry.name}
            </Link>
          )
        )
      })}
    </div>
  )
}
export function WelcomeLink() {
  return (
    <Link
      to={PATHS.HOME}
      state={newWorkspaceTabHistory}
      className="grid h-full place-items-center p-2 text-sm"
    >
      Open Home
    </Link>
  )
}
