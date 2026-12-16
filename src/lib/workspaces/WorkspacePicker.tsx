import { Menu } from '@headlessui/react'
import { useSignals } from '@preact/signals-react/runtime'
import { CustomIcon } from '@src/components/CustomIcon'
import { SearchablePicker } from '@src/lib/searchablePicker/SearchablePicker'
import { reportRejection } from '@src/lib/trap'
import type { Workspace } from '@src/lib/workspaces/layout'
import type {
  WorkspaceLibrary,
  WorkspaceManagement,
} from '@src/lib/workspaces/library'
import { createContext, useLayoutEffect } from 'react'
import { Link } from 'react-router-dom'
import { buildDialogUrl, PATHS } from '@src/lib/routePaths'

type Selection = WorkspaceManagement & {
  workspace?: Workspace
  library?: WorkspaceLibrary
  settingsHref: string
}
export function workspaceSettingsHref(location: {
  pathname: string
  search: string
}) {
  return (
    buildDialogUrl(
      location.pathname.replace(/\/settings$/, ''),
      PATHS.SETTINGS,
      location.search,
      'user'
    ) + '#workspaces'
  )
}
export const WorkspaceSelectionContext = createContext<Selection | undefined>(
  undefined
)

export function WorkspacePicker({
  settingsHref,
  share,
  projectProblem,
  options,
  workspace,
  select,
  library,
}: Selection & { workspace: Workspace }) {
  useSignals()
  useLayoutEffect(() => {
    if (!library) return
    const management = { select, share, projectProblem, options }
    library.management.value = management
    return () => {
      if (library.management.peek() === management)
        library.management.value = undefined
    }
  }, [library, select, share, projectProblem, options])
  const current = library?.active.value
  const choose = (id: string) =>
    void Promise.resolve(select(id)).catch(reportRejection)
  return (
    <div className="flex shrink-0 items-center gap-0.5 [-webkit-app-region:no-drag]">
      <SearchablePicker
        label="Workspace"
        buttonLabel="Show workspaces"
        value={workspace.id}
        options={options}
        onChange={choose}
      />
      {library && current && (
        <Menu as="div" className="relative">
          <Menu.Button
            className="m-0 inline-flex h-7 w-7 items-center justify-center rounded-md border-0 bg-transparent p-0 text-default hover:bg-black/5 focus-visible:outline focus-visible:outline-primary disabled:opacity-50 dark:hover:bg-white/10"
            disabled={current.arranging.value}
            title="Workspace options"
            aria-label="Workspace options"
          >
            <CustomIcon name="three-dots" className="h-4 w-4" aria-hidden />
          </Menu.Button>
          <Menu.Items className="absolute right-0 top-full z-50 mt-1 flex w-48 flex-col rounded-lg border b-4 bg-default p-1 text-default shadow-lg dark:!bg-chalkboard-80">
            <Menu.Item>
              <button
                type="button"
                className="menuButton ui-active:bg-primary/15"
                onClick={current.begin}
              >
                Arrange
                <CustomIcon name="layout" className="h-4 w-4" aria-hidden />
              </button>
            </Menu.Item>
            <Menu.Item>
              <button
                type="button"
                className="menuButton ui-active:bg-primary/15"
                onClick={() => current.reset(workspace)}
              >
                Reset layout
              </button>
            </Menu.Item>
            <Menu.Item>
              <Link
                to={settingsHref}
                className="menuButton ui-active:bg-primary/15"
              >
                Manage Workspaces
              </Link>
            </Menu.Item>
          </Menu.Items>
        </Menu>
      )}
    </div>
  )
}
