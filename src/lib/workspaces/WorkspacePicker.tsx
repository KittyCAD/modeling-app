import { ActionButton } from '@src/components/ActionButton'
import { Menu } from '@headlessui/react'
import {
  ArrangeBarSlot,
  useArrangeToggleRef,
} from '@src/lib/workspaces/ArrangeBarTarget'
import { CustomIcon } from '@src/components/CustomIcon'
import { LayoutHistoryButtons } from '@src/lib/workspaces/LayoutHistoryButtons'
import {
  leaves,
  type Arrangement,
  type Workspace,
} from '@src/lib/workspaces/layout'
import { selectedTab, type createWorkspaceTabs } from '@src/lib/workspaces/tabs'
import { switchWorkspace } from '@src/lib/workspaces/workspaceSwitch'
import { reportRejection } from '@src/lib/trap'
import { useSignals } from '@preact/signals-react/runtime'
import type { WorkspaceManagement } from '@src/lib/workspaces/library'
import { createContext } from 'react'
import { Link } from '@src/lib/navigation/NavigationView'
import type { settingsLink } from '@src/lib/settings/navigation'
import styles from './ArrangeBar.module.css'

type Selection = WorkspaceManagement & {
  tabs?: ReturnType<typeof createWorkspaceTabs>
  workspace?: Workspace
  arrangement?: Arrangement
  settings: ReturnType<typeof settingsLink>
}
export const WorkspaceSelectionContext = createContext<Selection | undefined>(
  undefined
)

function OpenDesign({
  tabs,
  arrangement,
}: {
  tabs: ReturnType<typeof createWorkspaceTabs>
  arrangement: Arrangement
}) {
  useSignals()
  const tab = selectedTab(tabs)
  const current = tabs.selection.value
  if (
    !tab ||
    tab.scope === 'global' ||
    current?.tabId !== tab.id ||
    current.arrangement !== arrangement
  )
    return null

  // A pinned preview can show a different model than the selected file.
  const preview = leaves(arrangement.get()).find(
    (item) => item.areaId === 'kcl.modeling' && !item.collapsed
  )
  const lock =
    preview &&
    arrangement.fileLocks.get(tab.opening, preview.id, preview.areaId)
  const file =
    lock?.available.value && !lock.view.editor.signal.aborted
      ? lock.view.editor.src.value
      : undefined
  const destination = file
    ? 'modeling'
    : current.options.find(
        (option) =>
          option.globalId === 'design' && option.defaultScope === 'project'
      )?.id
  if (!destination) return null
  return (
    <ActionButton
      Element="button"
      type="button"
      variant="primary"
      size="sm"
      onClick={() => {
        if (tabs.selection.peek()?.arrangement === arrangement)
          void switchWorkspace(tabs.selection, destination, { file }).catch(
            reportRejection
          )
      }}
    >
      <CustomIcon name="arrowRight" aria-hidden="true" />
      <span>Open in Design Workspace</span>
    </ActionButton>
  )
}

export function WorkspaceOptions({
  tabs,
  settings,
  workspace,
  arrangement: current,
}: Selection & { workspace: Workspace }) {
  const toggle = useArrangeToggleRef()
  if (!current) return null
  return (
    <ArrangeBarSlot>
      <div className={styles.options}>
        {tabs && workspace.id === 'home.preview' && (
          <OpenDesign tabs={tabs} arrangement={current} />
        )}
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
              <Link {...settings} className="menuButton">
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
