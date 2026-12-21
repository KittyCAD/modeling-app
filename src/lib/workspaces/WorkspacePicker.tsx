import { Menu } from '@headlessui/react'
import { useSignals } from '@preact/signals-react/runtime'
import { CustomIcon } from '@src/components/CustomIcon'
import type { Arrangement, Workspace } from '@src/lib/workspaces/layout'
import type { WorkspaceManagement } from '@src/lib/workspaces/library'
import { createContext } from 'react'
import { Link } from 'react-router-dom'
import { buildDialogUrl, PATHS } from '@src/lib/routePaths'

type Selection = WorkspaceManagement & {
  workspace?: Workspace
  arrangement?: Arrangement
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

export function WorkspaceOptions({
  settingsHref,
  workspace,
  arrangement: current,
}: Selection & { workspace: Workspace }) {
  useSignals()
  return (
    <div className="flex shrink-0 items-center gap-0.5 [-webkit-app-region:no-drag]">
      {current && (
        <button
          type="button"
          className="m-0 inline-flex h-7 items-center gap-1 rounded-md border-0 bg-transparent px-2 text-xs font-medium text-default hover:bg-3 focus-visible:outline focus-visible:outline-primary aria-pressed:bg-primary/15 aria-pressed:ring-1 aria-pressed:ring-inset aria-pressed:ring-primary/60 aria-pressed:hover:bg-primary/25"
          aria-pressed={current.arranging.value}
          title={
            current.arranging.value
              ? 'Keep changes and exit Arrange mode'
              : 'Arrange Workspace'
          }
          onClick={current.arranging.value ? current.submit : current.begin}
        >
          <CustomIcon name="layout" className="h-4 w-4" aria-hidden />
          Arrange
        </button>
      )}
      {current && (
        <Menu as="div" className="relative">
          <Menu.Button
            className="m-0 inline-flex h-7 w-7 items-center justify-center rounded-md border-0 bg-transparent p-0 text-default hover:bg-black/5 focus-visible:outline focus-visible:outline-primary disabled:opacity-50 dark:hover:bg-white/10"
            disabled={current.arranging.value}
            title="Workspace options"
            aria-label="Workspace options"
          >
            <CustomIcon name="three-dots" className="h-4 w-4" aria-hidden />
          </Menu.Button>
          <Menu.Items className="workspaceDropdown absolute right-0 top-full z-50 mt-1 flex w-48 flex-col rounded-lg border b-4 bg-default p-1 text-default shadow-lg">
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
