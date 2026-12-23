import { ActionButton } from '@src/components/ActionButton'
import { Menu } from '@headlessui/react'
import {
  ArrangeBarSlot,
  useArrangeToggleRef,
} from '@src/lib/workspaces/ArrangeBarTarget'
import { CustomIcon } from '@src/components/CustomIcon'
import { LayoutHistoryButtons } from '@src/lib/workspaces/LayoutHistoryButtons'
import type { Arrangement, Workspace } from '@src/lib/workspaces/layout'
import type { WorkspaceManagement } from '@src/lib/workspaces/library'
import { createContext } from 'react'
import { Link } from 'react-router-dom'
import { buildDialogUrl, PATHS } from '@src/lib/routePaths'
import styles from './ArrangeBar.module.css'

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
  const toggle = useArrangeToggleRef()
  if (!current) return null
  return (
    <ArrangeBarSlot>
      <div className={styles.options}>
        <Menu
          as="div"
          className="relative flex shrink-0 items-center rounded-md bg-default/60"
        >
          <ActionButton
            Element="button"
            variant="ghost"
            size="sm"
            type="button"
            className="min-w-[5.5rem] !rounded-r-none"
            ref={toggle}
            title="Arrange Workspace"
            onClick={current.begin}
          >
            <CustomIcon
              name="layout"
              className="h-4 w-4 text-primary"
              aria-hidden
            />
            Arrange
          </ActionButton>
          <Menu.Button
            className="relative m-0 inline-flex h-7 w-7 items-center justify-center rounded-l-none rounded-r-md border-0 bg-transparent p-0 text-default before:absolute before:inset-y-1.5 before:left-0 before:w-px before:bg-current before:opacity-20 enabled:hover:bg-3 aria-expanded:bg-3 focus-visible:outline focus-visible:outline-primary disabled:!bg-transparent disabled:opacity-50"
            title="Workspace options"
            aria-label="Workspace options"
          >
            <CustomIcon name="caretDown" className="h-4 w-4" aria-hidden />
          </Menu.Button>
          <Menu.Items className="studio-menu absolute right-0 top-full z-50 mt-1 flex w-48 flex-col p-1">
            <Menu.Item>
              <ActionButton
                Element="button"
                variant="ghost"
                size="sm"
                type="button"
                className="menuButton"
                onClick={() => current.reset(workspace)}
              >
                Reset layout
              </ActionButton>
            </Menu.Item>
            <Menu.Item>
              <Link to={settingsHref} className="menuButton">
                Manage Workspaces
              </Link>
            </Menu.Item>
          </Menu.Items>
        </Menu>
        <LayoutHistoryButtons current={current} />
      </div>
    </ArrangeBarSlot>
  )
}
