import { renderWorkspaceItem } from '@src/lib/appHeader/AppHeader'
import type {
  AppHeaderItem,
  HeaderCapability,
} from '@src/lib/appHeader/registry/contract'
import { StatusBar } from '@src/lib/statusBar/StatusBar'
import type { StatusBarItemType } from '@src/lib/statusBar/statusBarTypes'
import type { StatusContext } from '@src/lib/workspaces/WorkspaceStatus'

export function WorkspaceStatusBar({
  workspace,
  headerItems,
  capability,
  globalItems,
  localItems,
}: {
  workspace?: StatusContext
  capability?: HeaderCapability
  headerItems: readonly AppHeaderItem[]
  globalItems: StatusBarItemType[]
  localItems: StatusBarItemType[]
}) {
  const actions = (side: NonNullable<AppHeaderItem['workspacePlacement']>) =>
    headerItems
      .filter((item) => item.workspacePlacement === side)
      .map((item) => renderWorkspaceItem(item, capability))
  return (
    <StatusBar
      position="top"
      workspace={workspace}
      globalItems={globalItems}
      localItems={localItems}
      actions={{ start: actions('start'), end: actions('end') }}
      trailing={
        <div className="ml-1 flex shrink-0 items-center border-l b-4 pl-2 empty:hidden">
          {actions('options')}
        </div>
      }
    />
  )
}
